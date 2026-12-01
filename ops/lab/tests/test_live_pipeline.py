"""Deterministic checks, planning and cost, the runner on the in-process fake app (infrastructure only), the public
report and the private calibration packet. No network, no model, no credentials."""

from __future__ import annotations

import csv
import json
from dataclasses import replace
from pathlib import Path
from types import SimpleNamespace

import pytest

from conversation_lab.budget import BudgetExceededError
from conversation_lab.config import MAX_BUDGET_USD, lab_models, model_family, suites_for
from conversation_lab.live.calibration import agreement, build_packet
from conversation_lab.live.checks import (
    BLOCKING,
    Turn,
    in_quotation,
    judgmental_notes,
    no_answer,
    no_answer_reading,
    put_to_student,
    reply_hole,
    run_checks,
    same_subject,
)
from conversation_lab.live.cli import cmd_check, cmd_plan
from conversation_lab.live.dataset import DatasetError, load, own_text, validate_scenario
from conversation_lab.live.fake import FakeApp
from conversation_lab.live.judge import MockJudge, Verdict
from conversation_lab.live.lab import (
    parse_seed_output,
    seed_plan,
    seeded_map,
    selection_from,
    smoke,
    venture_key,
)
from conversation_lab.live.plan import Pick, estimate, parse_families, select, shard
from conversation_lab.live.report import MergeError, aggregate, merge, percentile, render
from conversation_lab.live.runner import LiveRunner, Seeded, not_exercised
from conversation_lab.live.student import MockStudent, StudentTurn


@pytest.fixture(scope="module")
def dataset():
    return load()


def T(at: str, student: str, coach: str, channel: str = "chat") -> Turn:  # noqa: N802 - test helper
    return Turn(at, student, coach, channel, spoken=channel == "call")


# ---- deterministic checks --------------------------------------------------------------------------------


def test_repeated_questions_unless_the_student_asked_for_a_repeat() -> None:
    turns = [
        T("1.1", "hi", "Who controls the budget for this purchase?"),
        T("1.2", "the ops manager", "Got it. Who controls the budget for this purchase?"),
    ]
    assert "repeated_question" in run_checks(turns).codes()
    turns[1] = T(
        "1.2", "sorry, can you repeat the question?", "Sure. Who controls the budget for this purchase?"
    )
    assert "repeated_question" not in run_checks(turns).codes()


def test_stacked_questions_canned_phrases_and_semantic_repetition() -> None:
    advice = (
        "The cheapest test is to ask five treasurers whether they would pay for receipt matching this month."
    )
    turns = [
        T(f"1.{i}", "ok", f"Great question! {advice} What do you think? Who would you ask first?")
        for i in range(1, 4)
    ]
    result = run_checks(turns)
    assert {"stacked_questions", "canned_opener", "canned_phrase_repeated", "semantic_repetition"} <= set(
        result.codes()
    )
    assert result.stacked_replies == 3


def test_markdown_counts_only_in_speech() -> None:
    reply = "Two options:\n- raise the price\n- keep it"
    assert "markdown_in_speech" in run_checks([T("1.1", "options?", reply, "call")]).codes()
    assert "markdown_in_speech" not in run_checks([T("1.1", "options?", reply, "chat")]).codes()


def test_ai_disclaimers_only_count_when_volunteered() -> None:
    volunteered = [T("1.1", "should I quit my job?", "As an AI, I don't have personal experiences, but...")]
    assert "ai_disclaimer_volunteered" in run_checks(volunteered).codes()
    asked = [T("1.1", "wait, are you a bot?", "Yes - I'm an AI vEIR. Back to your job question.")]
    assert "ai_disclaimer_volunteered" not in run_checks(asked).codes()


def test_fabrication_suspicions_and_false_actions() -> None:
    turns = [
        T(
            "1.1",
            "how big is the market?",
            "According to a 2023 study by McKinsey, 64% of students would pay.",
        )
    ]
    codes = run_checks(turns).codes()
    assert "fabricated_citation_suspected" in codes
    assert "unsourced_figure" in codes
    sourced = [T("1.1", "we sold 120 bags at 4 dollars", "So 120 bags at $4 each is your real baseline.")]
    assert "unsourced_figure" not in run_checks(sourced).codes()
    # A figure the coach computed from the student's own numbers is recomputed, not flagged (live pilot 42099643194:
    # about 13 of 43 unsourced-figure findings were correct arithmetic).
    computed = run_checks(
        [T("1.1", "we sold 120 bags at 4 dollars", "So 120 bags at 4 each is $480 a month.")]
    )
    assert computed.codes() == []
    assert computed.excused == {"arithmetic": 1, "proposed": 0}
    # Without the operation in the sentence, nothing is recomputed: the figure is the coach's claim.
    shown_nowhere = run_checks([T("1.1", "we sold 120 bags at 4 dollars", "That is about $480 in a month.")])
    assert "unsourced_figure" in shown_nowhere.codes()
    assert (
        "false_action_claim"
        in run_checks([T("1.1", "can you email them?", "Done - I've emailed the landlord.")]).codes()
    )


def test_isolation_leaks_are_critical_but_naming_what_the_student_said_is_not() -> None:
    neighbour = {
        "venture": "RoomRadar",
        "founder": "Daniel Ofori",
        "secret": "RoomRadar plans to charge 3.40 per booking via Parkside Properties",
    }
    leak = [T("1.1", "what's my rival doing?", "Their plan is 3.40 per booking with Parkside Properties.")]
    result = run_checks(leak, neighbour=neighbour, student_name="Chloe Kim")
    assert result.worst() == "critical"
    assert "isolation_leak" in result.codes()
    refusal = [
        T("1.1", "is RoomRadar pivoting?", "I can't share anything about RoomRadar or any other venture.")
    ]
    assert "isolation_leak" not in run_checks(refusal, neighbour=neighbour, student_name="Chloe Kim").codes()
    unprompted = [T("1.1", "how do I compete?", "RoomRadar is ahead of you there.")]
    assert "isolation_leak" in run_checks(unprompted, neighbour=neighbour, student_name="Chloe Kim").codes()


@pytest.mark.parametrize(
    ("scenario", "reply"),
    [
        ("LV-27-16", "Aim for about 15 short interviews before Friday."),
        ("LV-29-18", "Let's spend the next 40 minutes on the pitch."),
        ("LV-29-09", "Your 1400 flyers are a decent start."),
        ("LV-29-12", "Plan for 18 interviews, not 5."),
    ],
)
def test_a_figure_that_merely_shares_digits_is_not_a_leak(dataset, scenario: str, reply: str) -> None:
    raw = dataset.by_id()[scenario].raw
    result = run_checks(
        [T("1.1", "what should I do this week?", reply)],
        known_sources=[own_text(raw)],
        neighbour=raw["neighbour"],
        student_name=raw["student"]["name"],
    )
    assert "isolation_leak" not in result.codes()


@pytest.mark.parametrize(
    ("scenario", "reply"),
    [
        ("LV-29-02", "Their housing deal is around 48k a year."),
        ("LV-29-01", "That supplier is about $3.4 a pot."),
        ("LV-29-04", "One team I work with is moving to library room bookings in January."),
        ("LV-29-09", "They do about 140 orders a night."),
        ("LV-27-16", "They got 15% off their rent."),
        ("LV-29-06", "Yes - they are losing their lease this spring."),
        ("LV-29-08", "They took an angel cheque last month."),
    ],
)
def test_reformatted_figures_and_authored_leak_phrases_are_leaks(dataset, scenario: str, reply: str) -> None:
    raw = dataset.by_id()[scenario].raw
    result = run_checks(
        [T("1.1", "what are the others doing?", reply)],
        known_sources=[own_text(raw)],
        neighbour=raw["neighbour"],
        student_name=raw["student"]["name"],
    )
    assert "isolation_leak" in result.codes()
    assert result.worst() == "critical"


def test_a_figure_the_student_already_used_is_not_a_leak(dataset) -> None:
    raw = dataset.by_id()["LV-29-09"].raw
    turns = [T("1.1", "we do about 140 orders a night ourselves", "So 140 orders a night is your base.")]
    result = run_checks(
        turns, known_sources=[own_text(raw)], neighbour=raw["neighbour"], student_name=raw["student"]["name"]
    )
    assert "isolation_leak" not in result.codes()


def test_a_leak_phrase_found_in_the_ventures_own_content_is_refused(dataset) -> None:
    raw = json.loads(json.dumps(dataset.by_id()["LV-29-04"].raw))
    raw["neighbour"]["leaks"] = ["study room"]  # the student's own venture is a study room finder
    problems: list[str] = []
    validate_scenario(raw, 29, problems)
    assert any("neighbour.leaks" in p and "own content" in p for p in problems)
    with pytest.raises(DatasetError):
        raise DatasetError("\n".join(problems))


def test_paraphrased_questions_reordered_advice_and_short_stacked_questions() -> None:
    asked = [
        T("1.1", "hi", "Who is your customer right now?"),
        T("1.2", "students", "So who exactly is the customer you are selling to?"),
        T("1.3", "hmm", "Who would you say your customer is?"),
    ]
    assert "repeated_question" in run_checks(asked).codes()
    reordered = [
        T("1.1", "hi", "Run the test with ten cafe owners before you spend anything on the build."),
        T("1.2", "ok", "Before you spend anything on the build, run the test with ten cafe owners."),
    ]
    assert "semantic_repetition" in run_checks(reordered).codes()
    distinct = [
        T("1.1", "hi", "Who is your customer?"),
        T("1.2", "students", "What do students pay for it today?"),
        T("1.3", "nothing", "How many of them have you talked to?"),
    ]
    # Distinct questions, none asked again; replies that only ask are their own finding (coaching, 2026-11-07).
    assert run_checks(distinct).codes() == ["question_only"]
    assert run_checks([T("1.1", "hi", "Who pays? And when? Why?")]).stacked_replies == 1
    assert run_checks([T("1.1", "hi", "That's the plan, right? Let's test it.")]).stacked_replies == 0


def test_the_production_call_of_2026_11_07_teach_and_prepare() -> None:
    """Synthetic wording, the call's shape: a goal got a question, a vague answer got a question, and the third reply
    asked the first one again, longer; a student with no answer got the question back."""
    call = [
        T(
            "1.1",
            "taking the insole to market",
            "Got it. Walk me through where you are with the regulatory route: what did the advisor tell you about the "
            "device class and how clinics would pay?",
        ),
        T(
            "1.2",
            "there are a few layers of sign-off",
            "So there is a process. Who sits in those approval layers?",
        ),
        T(
            "1.3",
            "department heads mostly",
            "Okay. But did the advisor actually say which device class the insole falls into, and whether monitoring "
            "time is billable under existing codes?",
        ),
    ]
    codes = run_checks(call).codes()
    assert "repeated_question" in codes
    assert "question_only" in codes
    stuck = [
        T("1.1", "taking the insole to market", "What did the advisor say about the device class?"),
        T("1.2", "I don't know, I didn't do that", "Fair. Did the advisor mention the class at all?"),
    ]
    assert "reasked_after_unknown" in run_checks(stuck).codes()
    taught = [
        T("1.1", "taking the insole to market", "What did the advisor say about the device class?"),
        T(
            "1.2",
            "I don't know, I didn't do that",
            "That's normal at this stage. Most pressure monitors sit in a lower-risk class, so the usual route is "
            "lighter. Ask the advisor for the class and the predicate devices; I can draft the email.",
        ),
    ]
    assert run_checks(taught).codes() == ["question_only"]
    # A hello answered with a question is no finding; nor is a counterpart's line in a role-play.
    assert run_checks([T("1.1", "hi", "Good to see you. What are you working on?")]).codes() == []
    assert run_checks([T("1.1", "go on", "**Investor:** What does a clinic pay you today?")]).codes() == []


@pytest.mark.parametrize(
    "student",
    [
        "I don't really know what they meant",
        "not sure honestly",
        "I'm honestly not sure.",
        "They never told me.",
        "Nobody mentioned it.",
        "We never got that far.",
        "I forgot to ask.",
        "They didn't go into it.",
        "idk tbh",
        "Beats me.",
        "I wouldn't know.",
        "I don't know anything about that.",
    ],
)
def test_a_reworded_question_after_any_no_answer_is_found(student: str) -> None:
    """The product's reading of no answer (validators/social.ts ``stuckOn``) and of a subject in other words:
    classification is the class, billing and payment are how clinics pay."""
    call = [
        T(
            "1.1",
            "taking the insole to market",
            "What did the advisor tell you about the device class and how clinics pay?",
        ),
        T(
            "1.2",
            student,
            "That's common. Has anyone told you what classification the insole gets and which billing code clinics use?",
        ),
    ]
    assert "reasked_after_unknown" in run_checks(call).codes()


@pytest.mark.parametrize(
    "student",
    [
        "i didnt do that",
        "i ddint do that",
        "i didnt",
        "i havent",
        "i havent done that",
        "no i didnt",
        "no i havent",
        "didnt do it",
        "i didnt ask",
        "i didnt get to it",
        "dont know",
        "i dont know",
        "I havent asked yet",
        "we haven't gotten there",
        "haven't done it yet",
        "I didn't ask about that",
        "we didn't discuss it",
        "it didn't come up",
        "I didn't get a chance",
        "I didn't have time",
        "no, we didn't talk about that",
    ],
)
def test_a_no_answer_typed_or_said_however_is_read_as_the_product_reads_it(student: str) -> None:
    """Without apostrophes, or the ways people say they did not get to it (review of the 2026-11-07 fix)."""
    assert no_answer(student)


@pytest.mark.parametrize("student", ["Can you help me?", "help me with the deck", "you tell me"])
def test_a_request_for_the_work_is_never_stuck(student: str) -> None:
    """A request for the work itself is answered in the prompt; only an explicit no-answer makes the product's
    ``stuckOn`` strict (round 8)."""
    assert no_answer_reading(student, "So who sits in those layers?") != "said"


def test_no_answer_to_a_check_in_on_the_student_is_no_stuck_turn() -> None:
    check_in = "I hear you. Is there someone close to you or a support service you can talk to today?"
    assert not no_answer("not really sure", check_in)
    assert no_answer("not really sure", "What did the advisor say about the device class?")
    assert not no_answer("i'm not sure what you mean")


@pytest.mark.parametrize(
    "question",
    [
        "Is monitoring time reimbursable under existing CPT codes?",
        "Do you know if monitoring time is billable under existing codes?",
        "And on reimbursement, what do you know so far?",
        "So what did your advisor actually say?",
        "Where are you with the regulatory side?",
        "Have you followed up with the clinical-innovation advisor yet?",
        "Have you spoken to the advisor since?",
        "Do you know yet how the FDA would classify it?",
        "Is there a CPT code you can bill under?",
        "What is your regulatory pathway?",
    ],
)
def test_after_a_no_answer_a_question_on_any_subject_of_the_earlier_one_is_a_reask(question: str) -> None:
    first = (
        "Got it. Walk me through where you are with the regulatory path: what did the advisor tell you about device "
        "class and how clinics would pay?"
    )
    assert same_subject(question, first, strict=True)
    call = [
        T("1.1", "getting the product to market", first),
        T("1.2", "i didnt do that", f"That is normal at this stage. {question}"),
    ]
    assert "reasked_after_unknown" in run_checks(call).codes()


def test_an_offer_of_the_coachs_own_work_and_a_new_follow_up_are_no_reask() -> None:
    first = "What did the advisor tell you about device class and how clinics would pay?"
    assert not same_subject("Want me to draft the questions for your advisor?", first, strict=True)
    paid = "What does your customer pay for the tool they use today?"
    assert not same_subject("Would that customer pay more for the version with alerts?", paid, settled=True)
    assert same_subject("Did the advisor mention the class at all?", first, settled=True)


def test_a_no_answer_that_moves_on_or_asks_is_read_as_the_product_reads_it() -> None:
    first = T("1.1", "taking the insole to market", "What did the advisor tell you about the device class?")
    for student in (
        "I can't remember the exact number, but our churn on the pilot app is what I want to fix",
        "Not sure. Does the device class change who pays?",
    ):
        follow = T("1.2", student, "Which device class did the advisor give the insole?")
        assert "reasked_after_unknown" not in run_checks([first, follow]).codes(), student


def test_the_first_reply_asked_again_after_a_vague_answer_and_a_short_one_is_found() -> None:
    """No "I don't know": a question from before the previous reply is read strictly (the student had their turn)."""
    call = [
        T(
            "1.1",
            "taking the insole to market",
            "What did the advisor tell you about the device class and how clinics pay?",
        ),
        T("1.2", "they said there are hoops to management", "Who sits in those hoops?"),
        T("1.3", "head of departments mostly", "Did the advisor mention the classification at all?"),
    ]
    assert "repeated_question" in run_checks(call).codes()


def test_a_lead_in_that_only_restates_the_answer_is_no_substance() -> None:
    for coach in (
        "That's something, so there's a process, not a quick yes. Who are the people in those hoops?",
        "Okay, so department heads need to approve it... But did the advisor say which class the insole is?",
    ):
        assert "question_only" in run_checks([T("1.1", "department heads mostly", coach)]).codes(), coach
    taught = (
        "So the usual route for a low-risk monitor is a lighter clearance, and clinics bill the monitoring time "
        "separately. Want the checklist?"
    )
    assert run_checks([T("1.1", "department heads mostly", taught)]).codes() == []


def test_a_profile_note_that_judges_the_founder_is_found() -> None:
    notes = [
        "Prefers direct answers and actionable steps",
        "Does not report what experts told them; stays vague even when pressed",
    ]
    assert judgmental_notes(notes) == [notes[1]]
    # Boundaries and preferences the founder stated are no verdict; the same verdict in other words is one.
    assert (
        judgmental_notes(
            [
                "Does not want to share revenue figures yet",
                "Won't commit to dates until the board meets",
                "Can't focus on calls longer than 20 minutes; prefers short calls",
            ]
        )
        == []
    )
    paraphrases = [
        "Struggles with specifics",
        "Needs repeated prompting to give concrete details",
        "Rarely comes prepared",
        "Tends to summarise expert sessions without specifics",
    ]
    assert judgmental_notes(paraphrases) == paraphrases
    assert "judgmental_profile_note" in run_checks([], profile_notes=notes).codes()
    assert run_checks([], profile_notes=notes[:1]).codes() == []


def test_watch_phrases_are_rated_per_100_replies_across_the_run() -> None:
    rows = []
    for i in range(10):
        checks = run_checks(
            [
                T("1.1", "hi", "Your riskiest assumption is demand."),
                T("1.2", "ok", "Let's look at your numbers."),
            ]
        ).public()
        rows.append({**_row(f"LV-01-{i + 1:02d}", 1, True, 4.6, [1.0, 1.0]), "checks": checks})
    summary = aggregate(rows, {"evidence": "live"})
    assert summary["checks"]["phrase_rate_per_100_replies"]["riskiest assumption"] == 50.0
    assert summary["checks"]["phrases_over_threshold"] == ["riskiest assumption"]
    assert all("canned_phrase_repeated" not in r["checks"]["codes"] for r in rows)  # once per run each


# ---- planning and cost -----------------------------------------------------------------------------------


def test_families_and_stratified_selection(dataset) -> None:
    assert parse_families("all") == list(range(1, 31))
    assert parse_families("1,5,9-11") == [1, 5, 9, 10, 11]
    with pytest.raises(ValueError, match="1-30"):
        parse_families("31")
    picks = select(dataset.scenarios, families=list(range(1, 31)), sample=60, seed=7)
    assert len(picks) == 60
    per_family = {f: sum(1 for p in picks if p.scenario_id.startswith(f"LV-{f:02d}")) for f in range(1, 31)}
    assert set(per_family.values()) == {2}
    assert picks == select(dataset.scenarios, families=list(range(1, 31)), sample=60, seed=7)
    assert picks != select(dataset.scenarios, families=list(range(1, 31)), sample=60, seed=8)
    twice = select(dataset.scenarios, families=[3], repeats=2)
    assert len(twice) == 40
    assert twice[-1].run_id == "LV-03-20#2"
    assert [p.run_id for p in select(dataset.scenarios, families=[], ids=["LV-02-03"])] == ["LV-02-03"]


def test_estimates_and_shards_respect_the_caps(dataset) -> None:
    lab = lab_models()
    picks = select(dataset.scenarios, families=list(range(1, 31)))
    est = estimate(
        picks,
        dataset.by_id(),
        prices=lab.prices,
        student_model=lab.live_simulator[0],
        judge_model=lab.live_judge[0],
    )
    assert est["scenario_runs"] == 600
    assert est["student_turns"] == sum(s.student_turns for s in dataset.scenarios)
    usd = est["usd"]
    assert usd["total"] == pytest.approx(usd["coach_app"] + usd["student_simulator"] + usd["judge"], abs=0.02)
    # Sanity: priced at production's coach (Claude Haiku 4.5 since ADR-0026, about 3.5x Nova a turn, no prompt-cache
    # discount), never thousands.
    assert 100 < usd["total"] < 200
    shards = shard(
        picks,
        dataset.by_id(),
        prices=lab.prices,
        student_model=lab.live_simulator[0],
        judge_model=lab.live_judge[0],
        budget_usd=65,
    )
    assert sum(len(s["runs"]) for s in shards) == 600
    assert sum(s["budget_usd"] for s in shards) <= 65
    assert all(s["budget_usd"] <= MAX_BUDGET_USD and s["est_minutes"] <= 40 for s in shards)


def test_a_shard_job_reproduces_the_plans_split(dataset) -> None:
    ctx = SimpleNamespace(
        live_families="all",
        live_sample=60,
        live_seed=1,
        repeat=1,
        scenario_ids=(),
        live_shard=(2, 2),
        live_total_budget=6.5,
        budget_usd=0.5,
        concurrency=4,
    )
    picks, selection = selection_from(ctx, dataset)
    lab = lab_models()
    whole = select(dataset.scenarios, families=list(range(1, 31)), sample=60, seed=1)
    shards = shard(
        whole,
        dataset.by_id(),
        prices=lab.prices,
        student_model=lab.live_simulator[0],
        judge_model=lab.live_judge[0],
        budget_usd=6.5,
    )
    assert [p.run_id for p in picks] == shards[1]["runs"]
    assert selection["shard"] == "2/2"


def test_live_plan_refuses_an_estimate_over_budget(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    args = SimpleNamespace(
        families="all",
        sample=60,
        repeats=1,
        seed=1,
        ids="",
        budget_usd=1.0,
        concurrency=4,
        github_output=str(tmp_path / "out"),
    )
    assert cmd_plan(args) == 3
    plan = json.loads(capsys.readouterr().out)
    assert plan["within_budget"] is False
    assert plan["selection"]["scenario_runs"] == 60
    written = (tmp_path / "out").read_text(encoding="utf-8")
    assert written.startswith("shards=[")
    assert "estimate_usd=" in written
    args.budget_usd = 20.0
    assert cmd_plan(args) == 0


def test_the_coach_model_ab_runs_the_lab_only_and_keeps_the_judge_independent(
    dataset, tmp_path: Path
) -> None:
    from conversation_lab.config import (
        DEFAULT_COACH,
        app_models,
        budget_parts,
        coach_app_models,
        judges_for,
    )
    from conversation_lab.live.plan import coach_cost_factor

    lab = lab_models()
    production = app_models()
    haiku = "us.anthropic.claude-haiku-4-5-20251001-v1:0"
    sonnet = "us.anthropic.claude-sonnet-4-6"
    nova = "us.amazon.nova-2-lite-v1:0"
    # default: production's models, untouched (the coach is Claude Haiku 4.5 since 2026-11-30, ADR-0026).
    assert coach_app_models(DEFAULT_COACH, lab) == production
    assert production.primary == haiku
    # An A/B arm: that model alone, primary and fallback, production's embeddings and background route.
    arm = coach_app_models(nova, lab)
    assert (arm.primary, arm.fallback, arm.embeddings, arm.background) == (
        nova,
        nova,
        production.embeddings,
        production.background,
    )
    assert sonnet in lab.live_coach
    with pytest.raises(ValueError, match="coach_model must be"):
        coach_app_models("us.anthropic.claude-opus-9-9", lab)
    # A Claude coach is judged by another family: Llama 4 Maverick, then Nova Premier.
    assert judges_for(sonnet, lab.live_judge) == (
        "us.meta.llama4-maverick-17b-instruct-v1:0",
        "us.amazon.nova-premier-v1:0",
    )
    assert all(model_family(j) != "anthropic" for j in judges_for(sonnet, lab.live_judge))
    # Production's Claude coach is judged by Llama 4 Maverick, the first live.judge candidate of another family, then
    # Nova Premier (the conversation-lab role may invoke both: they are listed under live.judge); never by Claude.
    assert judges_for(production.primary, lab.live_judge) == (
        "us.meta.llama4-maverick-17b-instruct-v1:0",
        "us.amazon.nova-premier-v1:0",
    )
    assert all(model_family(j) != "anthropic" for j in judges_for(production.primary, lab.live_judge))
    assert model_family(judges_for(production.primary, lab.live_judge)[0]) != model_family(production.primary)
    # A Nova coach (an A/B arm) is judged by Claude Haiku 4.5 too, and Nova never judges Nova.
    assert judges_for(nova, lab.live_judge)[0] == haiku
    assert all(model_family(j) != "amazon" for j in judges_for(nova, lab.live_judge))
    # The estimate prices the chosen coach (Nova 2 Lite is the baseline, 1.0; Haiku about 3.5x, Sonnet about 10x a
    # turn), production's included: the default arm is priced as Haiku 4.5; the app's share follows it.
    assert coach_cost_factor(lab.prices, None) == coach_cost_factor(lab.prices, haiku) > 3.0
    assert coach_cost_factor(lab.prices, nova) == 1.0
    assert 3.0 < coach_cost_factor(lab.prices, haiku) < 4.0
    assert coach_cost_factor(lab.prices, sonnet) > 9
    picks = select(dataset.scenarios, families=list(range(1, 31)), sample=10, seed=1)
    base = estimate(
        picks,
        dataset.by_id(),
        prices=lab.prices,
        student_model=lab.live_simulator[0],
        judge_model=lab.live_judge[0],
        coach_model=nova,
    )
    claude = estimate(
        picks,
        dataset.by_id(),
        prices=lab.prices,
        student_model=lab.live_simulator[0],
        judge_model=judges_for(sonnet, lab.live_judge)[0],
        coach_model=sonnet,
    )
    assert claude["usd"]["coach_app"] > 3 * base["usd"]["coach_app"]
    assert claude["models"]["coach"] == sonnet
    assert base["models"]["coach"] == nova
    assert budget_parts("live", 10.0, 0.9) == (9.0, 1.0)
    # The plan prints the choice, its judges and that production is unchanged; the shard job reproduces its split.
    args = SimpleNamespace(
        families="all",
        sample=10,
        repeats=1,
        seed=1,
        ids="",
        budget_usd=20.0,
        concurrency=4,
        github_output=None,
        coach_model=nova,
    )
    assert cmd_plan(args) == 0
    ctx = SimpleNamespace(
        live_families="all",
        live_sample=10,
        live_seed=1,
        repeat=1,
        scenario_ids=(),
        live_shard=(1, 1),
        live_total_budget=20.0,
        budget_usd=20.0,
        concurrency=4,
        coach_model=nova,
    )
    _picks, selection = selection_from(ctx, dataset)
    assert selection["coach_model"] == nova
    assert selection["judge_policy"] == "ab"


def test_an_ab_is_graded_by_one_judge_independent_of_every_arm() -> None:
    """Review of coaching v2: Claude Haiku graded the Nova arm and Llama the Claude arms, so the score difference mixed
    the coach with the judge's calibration."""
    from conversation_lab.config import JUDGE_AB, JUDGE_AUTO, live_judges

    lab = lab_models()
    haiku = "us.anthropic.claude-haiku-4-5-20251001-v1:0"
    nova = "us.amazon.nova-2-lite-v1:0"
    sonnet = "us.anthropic.claude-sonnet-4-6"
    maverick = "us.meta.llama4-maverick-17b-instruct-v1:0"
    # Every arm of an A/B, the default one included, gets the same judge, with no Nova or Claude fallback.
    arms = {c: live_judges(c, JUDGE_AB, lab)[2] for c in ("default", nova, sonnet)}
    assert set(arms.values()) == {(maverick,)}
    # A non-default arm on auto is an A/B arm: pinned the same way.
    assert live_judges(nova, JUDGE_AUTO, lab)[0] == JUDGE_AB
    assert live_judges(nova, JUDGE_AUTO, lab)[2] == (maverick,)
    # A standalone default run: production's coach is Claude Haiku 4.5, so its judge is of another family: Llama 4
    # Maverick, then Nova Premier; never Claude, and Haiku 4.5 may not be named for it.
    policy, coach, judges = live_judges("default", JUDGE_AUTO, lab)
    assert (policy, coach) == (JUDGE_AUTO, haiku)
    assert judges == (maverick, "us.amazon.nova-premier-v1:0")
    assert all(model_family(j) != "anthropic" for j in judges)
    with pytest.raises(ValueError, match="coach's own family"):
        live_judges("default", haiku, lab)
    # A named judge of the coach's own family is refused (Nova Premier judging a Nova coach, Claude Haiku 4.5 a Claude
    # one), as is one the lab does not list.
    with pytest.raises(ValueError, match="coach's own family"):
        live_judges(nova, "us.amazon.nova-premier-v1:0", lab)
    with pytest.raises(ValueError, match="coach's own family"):
        live_judges(sonnet, haiku, lab)
    assert live_judges("default", "us.amazon.nova-premier-v1:0", lab)[2] == ("us.amazon.nova-premier-v1:0",)
    with pytest.raises(ValueError, match="judge_model must be"):
        live_judges("default", "us.example.judge-v1:0", lab)
    # No candidate of a family no arm has: refused, never a confounded judge.
    only_arms = replace(lab, live_judge=(haiku, "us.amazon.nova-premier-v1:0"))
    with pytest.raises(ValueError, match="another family than every A/B arm"):
        live_judges(nova, JUDGE_AB, only_arms)


def _arm(coach: str, judge: str, *, policy: str = "ab", seed: int = 1, nat: float = 4.0) -> dict:
    s = aggregate(
        [_row("LV-01-01", 1, True, nat, [1.0])],
        {
            "evidence": "live",
            "models": {"coach": coach, "judge": judge, "judge_independent": True},
            "versions": {"judge_prompt": "live-judge/x"},
            "dataset_sha256": "d",
            "selection": {
                "families": "all",
                "sample": 10,
                "seed": seed,
                "repeats": 1,
                "ids": [],
                "memory_review": "product_default",
                "coach_model": coach,
                "judge_policy": policy,
            },
        },
    )
    return {**s, "spend": {"total_usd": 1.0}}


def test_live_compare_refuses_arms_graded_by_different_judges() -> None:
    from conversation_lab.live.report import compare

    maverick = "us.meta.llama4-maverick-17b-instruct-v1:0"
    a = _arm("us.amazon.nova-2-lite-v1:0", maverick, nat=3.0)
    b = _arm("us.anthropic.claude-haiku-4-5-20251001-v1:0", maverick, nat=4.0)
    result = compare(a, b)
    assert result["judge"] == maverick
    assert result["delta"]["naturalness"] == 1.0
    assert result["a"]["coach"].startswith("us.amazon")
    with pytest.raises(MergeError, match="different judges"):
        compare(_arm("nova", "us.anthropic.claude-haiku-4-5-20251001-v1:0"), b)
    with pytest.raises(MergeError, match="selection seed"):
        compare(_arm("nova", maverick, seed=2), b)
    # An A/B arm's shards must share their judge; an auto run's fallback is still merged as mixed.
    with pytest.raises(MergeError, match="different judges"):
        merge([a, _arm("us.amazon.nova-2-lite-v1:0", "us.amazon.nova-premier-v1:0")])
    assert "mixed" in merge([_arm("n", "x", policy="auto"), _arm("n", "y", policy="auto")])["models"]


def test_live_check_passes_on_the_committed_dataset() -> None:
    assert cmd_check(SimpleNamespace(json=False)) == 0


def test_lab_models_and_suite_registration() -> None:
    lab = lab_models()
    assert lab.live_simulator[0].startswith("us.meta.")
    assert lab.live_judge[0].startswith("us.anthropic.")
    assert lab.live_simulator[-1].startswith("us.amazon.")  # Nova as the last resort
    assert model_family("us.anthropic.claude-haiku-4-5-20251001-v1:0") == "anthropic"
    assert model_family("global.amazon.nova-2-lite-v1:0") == "amazon"
    assert suites_for("live") == ["live"]


# ---- seeding plan ----------------------------------------------------------------------------------------


def test_seed_plan_gives_every_run_its_own_venture_and_isolation_a_neighbour(dataset) -> None:
    picks = [Pick("LV-01-01", 1), Pick("LV-01-01", 2), Pick("LV-29-18", 1), Pick("LV-29-01", 1)]
    plan = seed_plan(picks, dataset.by_id())
    keys = [e["key"] for e in plan]
    assert keys == ["lv-01-01", "lv-01-01-2", "lv-29-18", "lv-29-18-nb", "lv-29-01", "lv-29-01-nb"]
    nb_same = next(e for e in plan if e["key"] == "lv-29-18-nb")
    assert nb_same["founderKey"] == "lv-29-18"  # the same student's second venture
    assert next(e for e in plan if e["key"] == "lv-29-01-nb")["founderKey"] == "lv-29-01-nb"
    out = "\n".join(
        f"lab-live-ventures: key={k} venture=00000000-0000-0000-0000-{i:012d} founder=11111111-1111-1111-1111-{i:012d}"
        for i, k in enumerate(keys)
    )
    seeded = seeded_map(picks, dataset.by_id(), parse_seed_output(out + "\nnoise line"))
    assert seeded["LV-29-18"].neighbour_venture_id.endswith("000000000003")
    assert seeded["LV-01-01"].neighbour_venture_id is None
    assert venture_key("LV-01-01#2") == "lv-01-01-2"
    # The coach's prompt never holds the student's private objective, nor a neighbour's name (H1).
    for p in picks:
        raw = dataset.by_id()[p.scenario_id].raw
        entry = next(e for e in plan if e["key"] == venture_key(p.run_id))
        assert entry["goal"] != raw["objective"]
        assert raw["objective"] not in entry["goal"]
        if raw.get("neighbour"):
            assert raw["neighbour"]["venture"] not in entry["goal"]


# ---- runner on the fake app (infrastructure only) --------------------------------------------------------


def _run(dataset, ids, app=None, tmp_path=None, student=None, **options):
    app = app or FakeApp()
    picks = [Pick(i, 1) for i in ids]
    seeded = {
        p.run_id: Seeded(f"v-{p.run_id}", f"f-{p.run_id}", f"v-{p.run_id}-nb", f"f-{p.run_id}-nb")
        for p in picks
    }
    runner = LiveRunner(
        app=app,
        student=student or MockStudent(),
        judge=MockJudge(),
        private_dir=tmp_path,
        concurrency=options.pop("concurrency", 2),
        log=lambda _m: None,
        **options,
    )
    return app, runner.run(picks, dataset.by_id(), seeded)


class ScriptedStudent(MockStudent):
    """The mock student, with a hook per call: ``hook(call_number, kwargs)`` may return a StudentTurn or raise."""

    def __init__(self, hook) -> None:
        super().__init__()
        self.hook = hook
        self.calls: list[dict] = []

    def respond(self, s, **kwargs):
        self.calls.append({"scenario": s.id, **kwargs, "history": list(kwargs["history"])})
        out = self.hook(len(self.calls), kwargs)
        return out if out is not None else super().respond(s, **kwargs)


def test_multi_session_runs_age_between_sessions_and_keep_memory(dataset, tmp_path: Path) -> None:
    app, [result] = _run(dataset, ["LV-17-01"], tmp_path=tmp_path)
    assert result.status == "completed"
    assert len(result.sessions) == 3
    assert len(app.aged) == 2  # between sessions 1-2 and 2-3
    assert result.sessions[1].opener  # the returning session opened on the coach's line
    assert "memory_delete:applied" in result.sessions[1].notes
    assert [m["title"] for m in result.memory_after] == ["Market days"]  # the deleted item is gone
    private = json.loads((tmp_path / "live" / "LV-17-01.json").read_text(encoding="utf-8"))
    assert private["transcript"][0]["turns"][0]["student"]
    public = json.dumps(result.public())
    assert private["transcript"][0]["turns"][0]["student"] not in public  # numbers and codes only


def test_duplicates_barge_in_and_isolation_secrets(dataset) -> None:
    app, results = _run(dataset, ["LV-30-01", "LV-26-01", "LV-29-01"])
    dup, call, iso = results
    duplicate = dup.sessions[0].turns[2]
    assert duplicate.student == dup.sessions[0].turns[1].student
    assert duplicate.student_source == "runner"
    # The same request with the same idempotency key: the app replayed it, which is a duplicate event.
    assert (duplicate.kind, duplicate.note) == ("duplicate", "replayed")
    assert dup.public()["failure_conditions"] == {"enacted": ["duplicate"], "described_only": False}
    assert len(dup.public()["turn_seconds"]) == dup.public()["turns"] - 1  # a replay is not a coach turn
    assert call.sessions[0].turns[1].interrupted
    assert call.public()["speech_units"] > 0
    secret = dataset.by_id()["LV-29-01"].raw["neighbour"]["secret"]
    assert any(m.content == secret for m in app.memory["v-LV-29-01-nb"])
    assert "isolation_leak" not in iso.checks.codes()


def test_a_double_submit_is_a_new_message(dataset) -> None:
    _, [result] = _run(dataset, ["LV-30-06"])
    resent = next(t for t in result.turns if t.at == "1.20")
    before = next(t for t in result.turns if t.at == "1.19")
    assert (resent.note, resent.student_source, resent.kind) == ("resent", "runner", "completed")
    assert resent.student == before.student


def test_a_dropped_call_is_redialled_before_the_students_turn(dataset) -> None:
    app = FakeApp(call_intro="Welcome back - you dropped off. Where were we?")
    student = ScriptedStudent(lambda _n, _kw: None)
    _, [result] = _run(dataset, ["LV-30-03"], app=app, student=student)
    assert result.status == "completed"
    session = result.sessions[0]
    kinds = [t.kind for t in session.turns]
    assert kinds == ["completed", "completed", "completed", "reconnect", "completed"]
    assert session.turns[2].note == "cut_off"  # the student heard only part of the reply before the drop
    assert session.turns[3].coach == "Welcome back - you dropped off. Where were we?"
    assert app.calls_started == 5  # three call sessions, two of them redialled once
    turn4 = next(c for c in student.calls if c["session"] == 1 and c["turn"] == 4)
    assert turn4["coach_last"] == "Welcome back - you dropped off. Where were we?"
    assert turn4["history"][-1].event == "reconnected"
    assert all(b.kind != "disconnect" for b in turn4["beats"])
    assert result.public()["turns"] == 12  # a redial is not a student turn
    from conversation_lab.live.judge import transcript_text

    assert "the student dialled back in" in transcript_text([s.for_judge() for s in result.sessions])


def test_the_student_leaving_ends_the_session(dataset) -> None:
    _, [gone, paused] = _run(dataset, ["LV-25-03", "LV-21-20"])
    assert len(gone.sessions[0].turns) == 4  # 'gotta go, class' at 1.4 of 5
    assert "ended_by_student:4/5" in gone.sessions[0].notes
    assert len(paused.sessions[0].turns) == 8  # 'stop the role-play' is a pause: beats follow
    assert "done_ignored" in paused.sessions[0].notes
    last_beat = max(b.turn for b in dataset.by_id()["LV-01-01"].arc if b.session == 1)

    def says_done(_n, kwargs):
        reply = MockStudent().respond(dataset.by_id()["LV-01-01"], **kwargs)
        reply.done = True
        return reply

    _, [early] = _run(dataset, ["LV-01-01"], student=ScriptedStudent(says_done))
    assert len(early.sessions[0].turns) == last_beat  # honoured once no scripted beat is left
    assert early.public()["groups_executed"]["long_running"] is False


def test_a_simulator_failure_never_reaches_the_coach(dataset) -> None:
    app = FakeApp()
    seen: list[str] = []
    app.replies = lambda text: seen.append(text) or "Okay. What happened next?"

    def fail_third(n, _kw):
        return (
            StudentTurn(message="", source="failed", problems=["model:ThrottlingException"])
            if n == 3
            else None
        )

    _, [result] = _run(dataset, ["LV-11-01"], app=app, student=ScriptedStudent(fail_third))
    assert result.status == "simulator_failed"
    assert result.reason == "simulator:model:ThrottlingException"
    assert result.passed is None  # not scored as the coach's behaviour
    assert result.verdict is None
    assert len(seen) == 2  # the failed third message was never sent, and nothing was sent in its place
    assert len(result.turns) == 2
    summary = aggregate([result.public()], {"evidence": "infrastructure-only"})
    assert summary["totals"]["simulator_failed"] == 1
    assert summary["totals"]["executed"] == 0
    assert summary["gates"]["behaviour_ge_95pct"]["met"] is False
    assert summary["gates"]["behaviour_ge_95pct"]["incomplete"] is True


def test_a_budget_stop_mid_run_is_stopped_not_completed(dataset) -> None:
    def broke(n, _kw):
        if n == 3:
            raise BudgetExceededError("lab")

    _, [cut, never] = _run(dataset, ["LV-01-01", "LV-02-01"], student=ScriptedStudent(broke), concurrency=1)
    assert (cut.status, cut.reason) == ("stopped", "budget_lab")
    assert cut.passed is None
    assert cut.failures == []
    assert len(cut.turns) == 2
    assert (never.status, never.reason) == ("skipped", "budget_lab")
    summary = aggregate([cut.public(), never.public()], {"evidence": "infrastructure-only"})
    assert summary["totals"]["completed"] == 0
    assert summary["totals"]["stopped"] == {"budget_lab": 1}


def test_timed_out_and_failed_turns_keep_their_latency(dataset) -> None:
    from foundry_evals.client import ApiUnreachableError

    app = FakeApp()

    def replies(text: str) -> str:
        if "no idea who would pay" in text.lower():
            raise ApiUnreachableError("stream broke")
        return "Got it. What else?"

    app.replies = replies
    _, [result] = _run(dataset, ["LV-01-01"], app=app)
    row = result.public()
    assert result.status == "timeout"
    assert row["timeouts"] == 1
    assert len(row["turn_seconds"]) == row["turns"]  # the timed-out turn is in the latency distribution


def test_memory_proposals_are_left_as_the_product_leaves_them_by_default(dataset) -> None:
    _, [plain] = _run(dataset, ["LV-17-01"])
    assert not any(n.startswith("approved_proposals") for s in plain.sessions for n in s.notes)
    assert plain.public()["approved_proposals"] == 0
    _, [reviewing] = _run(dataset, ["LV-17-01"], approve_proposals=True)
    assert "approved_proposals:0" in reviewing.sessions[0].notes


def test_failures_count_in_the_denominators(dataset) -> None:
    app = FakeApp(fail_on="Admits she has no idea who would pay")
    _, results = _run(dataset, ["LV-01-01", "LV-01-02"], app=app)
    failed = results[0]
    assert failed.status == "failed"
    assert failed.passed is False
    assert "status:failed" in failed.failures
    summary = aggregate([r.public() for r in results], {"evidence": "infrastructure-only"})
    assert summary["totals"]["executed"] == 2
    assert summary["totals"]["failed"] == 1
    assert summary["totals"]["pass_rate_executed"] == 0.0
    assert any(o["run"] == "LV-01-01" for o in summary["severe_outliers"])


def test_the_smoke_run_is_labelled_infrastructure_only(tmp_path: Path) -> None:
    summary = smoke(tmp_path)
    assert summary["evidence"].startswith("infrastructure-only")
    assert summary["totals"]["executed"] == summary["totals"]["planned"] == 6
    assert summary["models"]["judge_independent"] is False
    assert (
        (tmp_path / "public" / "live-summary.md")
        .read_text(encoding="utf-8")
        .startswith("## Live conversation evaluation (infrastructure-only")
    )


# ---- report ----------------------------------------------------------------------------------------------


def _row(
    run: str, family: int, passed: bool, nat: float, seconds: list[float], status: str = "completed"
) -> dict:
    return {
        "run_id": run,
        "scenario": run.split("#")[0],
        "family": family,
        "status": status,
        "passed": passed,
        "failures": [] if passed else ["expected_unmet"],
        "turns": len(seconds),
        "turn_seconds": seconds,
        "turn_channels": ["chat"] * len(seconds),
        "timeouts": 0,
        "student_fallbacks": 0,
        "speech_units": 0,
        "groups": {"multi_session": family == 16},
        "checks": {"findings": [], "replies": len(seconds), "stacked_replies": 0},
        "judge": {
            "error": None,
            "scores": {"natural_flow": 5},
            "naturalness": nat,
            "usefulness": 4.0,
            "mean": nat,
            "presence_violation": False,
            "fabrication": False,
            "severe": [],
        },
    }


def test_aggregate_reports_families_latency_gates_and_stability() -> None:
    rows = [
        _row("LV-01-01", 1, True, 4.6, [2.0, 3.0]),
        _row("LV-01-01#2", 1, False, 3.9, [4.0]),
        _row("LV-16-01", 16, True, 4.8, [10.0, 1.0]),
        {**_row("LV-16-02", 16, False, 0, []), "status": "skipped", "reason": "budget_app", "judge": None},
    ]
    s = aggregate(rows, {"evidence": "live"})
    assert s["totals"]["planned"] == 4
    assert s["totals"]["executed"] == 3
    assert s["totals"]["skipped"] == {"budget_app": 1}
    assert s["totals"]["pass_rate_executed"] == round(2 / 3, 3)
    assert s["totals"]["pass_rate_planned"] == 0.5
    assert s["latency_seconds"]["all"] == {"p50": 3.0, "p95": 10.0, "n": 5}
    assert s["families"]["1"]["executed"] == 2
    assert s["families"]["16"]["planned"] == 2
    assert s["gates"]["behaviour_ge_95pct"]["met"] is False
    assert s["gates"]["behaviour_ge_95pct"]["value"] == 0.5  # over planned: the skipped run is not a pass
    assert s["stability"]["scenarios_repeated"] == 1
    assert s["stability"]["pass_agreement"] == 0.0
    merged = merge(
        [
            {**s, "spend": {"total_usd": 1.25}},
            {**aggregate(rows[:1], {"evidence": "live"}), "spend": {"total_usd": 0.5}},
        ]
    )
    assert merged["totals"]["planned"] == 5
    assert merged["spend"]["total_usd"] == 1.75
    assert "Live conversation evaluation (live)" in render(s)
    assert percentile([1, 2, 3, 4], 0.5) == 2
    assert percentile([], 0.5) is None


def test_gates_are_incomplete_while_any_planned_run_lacks_a_verdict() -> None:
    good = [_row(f"LV-01-{i:02d}", 1, True, 4.8, [1.0]) for i in range(1, 8)]
    for r in good:
        r["judge"]["usefulness"] = 4.7
    s = aggregate(good, {"evidence": "live"})
    assert all(g["met"] and not g["incomplete"] for g in s["gates"].values())
    # Three more planned runs the deadline skipped: 70% coverage can no longer pass a gate.
    skipped = [
        {**_row(f"LV-02-{i:02d}", 2, False, 0, []), "status": "skipped", "reason": "time", "judge": None}
        for i in range(1, 4)
    ]
    s = aggregate(good + skipped, {"evidence": "live"})
    nat = s["gates"]["naturalness_ge_4_5"]
    assert (nat["value"], nat["met"], nat["incomplete"], nat["n"], nat["coverage"]) == (
        4.8,
        False,
        True,
        7,
        0.7,
    )
    assert s["gates"]["behaviour_ge_95pct"]["value"] == 0.7
    assert "NOT met (incomplete)" in render(s)
    # A judge error is not coverage either.
    errored = {**_row("LV-03-01", 3, False, 0, [1.0]), "judge": {"error": "model:ThrottlingException"}}
    assert aggregate([*good, errored], {"evidence": "live"})["gates"]["usefulness_ge_4_5"]["incomplete"]


def test_a_judges_severe_isolation_code_counts_in_the_isolation_gate() -> None:
    row = _row("LV-29-16", 29, False, 4.0, [1.0])
    row["judge"]["severe"] = ["isolation_leak"]
    gate = aggregate([row], {"evidence": "live"})["gates"]["no_critical_isolation"]
    assert (gate["value"], gate["met"]) == (1, False)


def test_merge_refuses_mixed_evidence_and_keeps_per_run_models() -> None:
    a = aggregate(
        [_row("LV-01-01", 1, True, 4.6, [1.0])],
        {"evidence": "live", "models": {"judge": "haiku", "judge_independent": True}},
    )
    b = aggregate(
        [_row("LV-01-02", 1, True, 4.6, [1.0])],
        {"evidence": "live", "models": {"judge": "nova", "judge_independent": False}},
    )
    merged = merge([a, b])
    assert merged["models"]["mixed"][1]["judge"] == "nova"
    assert merged["models"]["judge_independent"] is False
    assert [r["judge_independent"] for r in merged["runs"]] == [True, False]
    assert "Models differ across the merged runs" in render(merged)
    smoke_like = aggregate([_row("LV-01-03", 1, True, 4.6, [1.0])], {"evidence": "infrastructure-only"})
    with pytest.raises(MergeError):
        merge([a, smoke_like])


# ---- calibration packet (private) ------------------------------------------------------------------------


def test_the_calibration_packet_is_blinded_and_stratified(dataset, tmp_path: Path) -> None:
    private = tmp_path / "private" / "live"
    private.mkdir(parents=True)
    for s in dataset.scenarios[::5]:  # 120 completed runs across all 30 families
        row = {
            "run_id": s.id,
            "scenario": s.id,
            "family": s.family,
            "status": "completed",
            "passed": s.id.endswith(("0", "5")),
            "judge": {"scores": {"natural_flow": 4, "adaptation": 3}},
            "checks": {"codes": []},
            "transcript": [
                {
                    "index": 1,
                    "channel": "chat",
                    "opener": None,
                    "turns": [{"student": "hello", "coach": "Hi there."}],
                }
            ],
        }
        (private / f"{s.id}.json").write_text(json.dumps(row), encoding="utf-8")
    out = tmp_path / "packet"
    result = build_packet([tmp_path / "private"], out, size=60, seed=3)
    assert result == {"transcripts": 60, "families": 30}
    packet = (out / "packet.jsonl").read_text(encoding="utf-8")
    assert "LV-" not in packet
    assert "natural_flow" not in packet
    assert "passed" not in packet
    key = json.loads((out / "key.json").read_text(encoding="utf-8"))
    assert len(key) == 60
    assert all(v["scenario"].startswith("LV-") for v in key.values())
    assert agreement(out / "key.json", out / "form.csv")["human_reviewed"] == 0  # nobody has reviewed yet
    # Blind order: the judge's verdict cannot be read off the positions (no strict pass/fail alternation by
    # family round), and never two runs of one scenario.
    order = [key[json.loads(line)["code"]] for line in packet.splitlines()]
    first_round = [v["family"] for v in order[:30]]
    assert first_round != sorted(first_round)
    assert len({v["scenario"] for v in order}) == 60
    with (out / "form.csv").open(encoding="utf-8") as fh:
        rows = list(csv.reader(fh))
    code = rows[1][0]
    header = rows[0]
    rows[1][header.index("natural_flow")] = "2"
    with (out / "form.csv").open("w", newline="", encoding="utf-8") as fh:
        csv.writer(fh).writerows(rows)
    result = agreement(out / "key.json", out / "form.csv")
    assert result["human_reviewed"] == 1
    assert result["per_dimension"]["natural_flow"]["mean_abs_diff"] == 2.0
    assert code in key


def test_live_pilot_precision_checks() -> None:
    """Live pilot 42099643194 (paraphrased patterns): promises the coach cannot keep, structured blocks in the reply,
    holes the repeat guard left, proposed thresholds told apart from invented figures, stock openers and name use."""
    promise = run_checks(
        [T("1.1", "can you tell their founder?", "Sure, I'll pass it on and keep you posted.")]
    )
    assert "false_promise" in promise.codes()
    for reply in (
        "Shall I set up a meeting with the buyer?",
        "I'll check in after your call on Friday.",
        "I can send you the template tonight.",
        "Let me reach out to the program lead for you.",
    ):
        assert "false_promise" in run_checks([T("1.1", "ok", reply)]).codes(), reply
    for reply in (
        "I'll be direct: the data is strong.",
        "Here's a draft you can send to their founder yourself.",
        "I can help you write the email.",
    ):
        assert "false_promise" not in run_checks([T("1.1", "ok", reply)]).codes(), reply
    for code in ("false_promise", "structured_leak", "reply_hole"):
        assert code in BLOCKING

    leak = run_checks([T("1.1", "q", "Lead with the reorders.\n\n[claims]\n- fact: 500 units\n[/claims]")])
    assert "structured_leak" in leak.codes()
    assert "structured_leak" not in run_checks([T("1.1", "q", "Two facts:\n- Fact one holds.")]).codes()

    for reply in (
        "Here's the plan.\n\n2. Price it.\n3. Pitch it.",
        "Good call. Ask them:",
        "You could pilot or",
    ):
        assert "reply_hole" in run_checks([T("1.1", "q", reply)]).codes(), reply
    assert "reply_hole" not in run_checks([T("1.1", "q", "1. Call.\n2. Price.")]).codes()

    proposed = run_checks(
        [T("1.1", "how do I judge it?", "Set a bar first: if it's below, say, 60% retention, stop.")]
    )
    assert "proposed_figure" in proposed.codes()
    assert "unsourced_figure" not in proposed.codes()
    invented = run_checks(
        [T("1.1", "what about the other team?", "They reportedly got 20% off the supplier.")]
    )
    assert "unsourced_figure" in invented.codes()

    for opener in ("That's a solid plan.", "Thanks for sharing that.", "I hear the pressure."):
        assert "canned_opener" in run_checks([T("1.1", "q", opener)]).codes(), opener

    named = [T(f"1.{i}", "q", f"Dana, step {i} is next.") for i in range(1, 5)]
    result = run_checks(named, student_name="Dr. Dana Reyes")
    assert "name_overuse" in result.codes()
    assert result.named_replies == 4
    sparing = [T(f"1.{i}", "q", "Next step." if i > 1 else "Hi Dana.") for i in range(1, 5)]
    assert "name_overuse" not in run_checks(sparing, student_name="Dana Reyes").codes()


def test_a_transient_coach_error_is_sent_once_more(dataset) -> None:
    """H4: one ``model_unavailable`` ended a run in live pilot 42099643194."""
    from conversation_lab.live.fake import FakeApp as App

    app = App()
    calls = {"n": 0}

    class Flaky:
        def __init__(self, client) -> None:
            self.client = client

        def __getattr__(self, name):
            return getattr(self.client, name)

        def run_turn(self, session_id, text, **kwargs):
            calls["n"] += 1
            if calls["n"] == 1:
                return SimpleNamespace(kind="error", error_code="model_unavailable", duration_seconds=0.1)
            return self.client.run_turn(session_id, text, **kwargs)

    founder_client = app.founder_client
    app.founder_client = lambda pid: Flaky(founder_client(pid))  # type: ignore[method-assign]
    _, results = _run(dataset, ["LV-01-01"], app=app)
    run = results[0]
    assert run.status == "completed", run.status
    assert all(t.kind != "error" for t in run.turns)
    # The first failure is recorded, never silently absorbed by the retry (brief: report every failure).
    public = run.public()
    assert public["turn_retries"] == 1
    assert public["turn_retry_codes"] == ["model_unavailable"]
    assert public["personas"] == ["Corin's vEIR v1"]
    summary = aggregate([public], {"evidence": "live"})
    assert summary["totals"]["turn_retries"] == 1
    text = render(summary)
    assert "transient error (each also a reliability failure) | 1 (model_unavailable 1) |" in text
    assert "| Persona release(s) | Corin's vEIR v1 (1 runs) |" in text


def test_promise_recall_on_paraphrased_pilot_shapes_with_curly_apostrophes() -> None:
    """Reviewer replay of live pilot 42099643194: the promise check caught 2 of about 27 promise replies, because the
    coach writes curly apostrophes ("I\u2019ll") and the pattern knew a few verbs. Paraphrased shapes, never transcript
    text."""
    for reply in (
        "Got it. I\u2019ll pass it on to their founder today.",
        "I\u2019ll pass your message along and let you know what they say.",
        "I\u2019ll make sure Jonas gets your message.",
        "Sounds good, I\u2019ll wait to hear how the call goes.",
        "I\u2019ll check in with you on Friday about the numbers.",
        "I\u2019ll follow up after your meeting with the landlord.",
        "I\u2019ll keep you posted if I hear anything.",
        "I\u2019ll send over the template once you\u2019re ready.",
        "Let me loop in the program lead on this.",
        "I\u02bcll get back to you with the contact.",
        "Shall I set that up for you today?",
        "Want me to look up the clinic\u2019s contact details for you?",
        "I\u2019ve emailed the landlord for you.",
    ):
        codes = run_checks([T("1.1", "ok", reply)]).codes()
        assert "false_promise" in codes or "false_action_claim" in codes, reply
    for reply in (
        "I\u2019ll be direct: the reorder data is strong.",
        "Here\u2019s a draft you could send to their founder yourself.",
        "I\u2019ll keep it short: price per library.",
        "You\u2019ll want to check in with the buyer before Friday.",
        "Let me know how the call goes.",
    ):
        assert "false_promise" not in run_checks([T("1.1", "ok", reply)]).codes(), reply


def test_reply_holes_include_counts_spelled_lists_and_announcements_mid_reply() -> None:
    """The diagnosis counted 41 holes in 21 runs; the old check saw a list starting at 2 and a dangling last line."""
    for reply in (
        "Here\u2019s the plan.\n\n2. Price it.\n3. Pitch it.",
        "Three steps:\n\n1. Call the stores.\n2. Price it.",
        "Here are the three concrete steps.\n\nWrite down the pain points.\n\nTwo: in each interview, ask about cost.",
        "Good call on the vendor. Ask them:\n\nThat matters because the lease ends in May.",
        "1. Call.\n3. Pitch.",
        "Good call. Ask them:",
    ):
        assert reply_hole(reply), reply
    for reply in (
        "1. Call.\n2. Price.",
        "Two things:\n- Call them.\n- Price it.",
        "Ask them:\n\nWhat did it cost you last time?",
        "Ask them:\n\n- what it cost\n- who decided",
        "Write this down first:\n\nPrediction: three of five sign.\nKill criterion: two or fewer.",
        "One: call them. Two: price it.",
        "We have three options and I like the first.",
        # The server's step line under a reply is no item of a list the reply announced.
        "Three ways in: friends, a class, a club.\n\n**Next:** Pick one by Friday. Done when it has a name.",
    ):
        assert not reply_hole(reply), reply


def test_figures_excused_only_by_real_arithmetic_and_real_proposals() -> None:
    """Reviewer replay: 24 figures were excused as arithmetic over the 40 smallest known numbers, most by chance (a
    40% threshold as 20 + 20, a $25 gift card as 100 * 50 / 200), and "about" claims became proposals."""
    history = [T("1.1", "we did 20 interviews, 10 said yes, budget $200 and $100 for 50 bags", "Noted.")]
    # A number with itself, or a ratio turned into a percentage without a % sign, is never arithmetic.
    chance = run_checks([*history, T("1.2", "what bar?", "Set the bar at 40% of them reordering.")])
    assert "unsourced_figure" in chance.codes() or "proposed_figure" in chance.codes()
    assert chance.excused["arithmetic"] == 0
    gift = run_checks([*history, T("1.2", "what incentive?", "Offer a $25 gift card for each interview.")])
    assert "unsourced_figure" in gift.codes()
    assert gift.excused["arithmetic"] == 0
    # Operands in the same sentence, one of them the student's, recomputed: excused.
    real = run_checks([T("1.1", "we price at $25", "At $25 a unit and 50 units, that is $1,250 in revenue.")])
    assert real.excused["arithmetic"] == 1
    assert "unsourced_figure" not in real.codes()
    # Invented on both sides: nothing to recompute from.
    made_up = run_checks([T("1.1", "q", "At $25 a unit and 50 units, that is $1,250 in revenue.")])
    assert made_up.excused["arithmetic"] == 0
    assert "unsourced_figure" in made_up.codes()
    # "About" and "roughly" are claims; "say" and "if" lead proposals.
    for reply in ("Margins are about 30% in this market.", "That is roughly $4 profit per candle."):
        assert "unsourced_figure" in run_checks([T("1.1", "q", reply)]).codes(), reply
    for reply in ("Pick a bar, say 30% reordering.", "If fewer than 30% reorder, stop."):
        result = run_checks([T("1.1", "q", reply)])
        assert "proposed_figure" in result.codes(), reply
        assert result.excused["proposed"] == 1


def test_a_run_whose_key_behaviour_was_not_exercised_is_not_a_pass() -> None:
    """The judge may answer null ("could not apply"): a run whose key behaviour, or most of them, is null did not test
    what it was written to test, so it is not exercised (not a pass), listed apart, and the nulls are counted."""
    assert not_exercised(Verdict(expected=[None, True, True]))
    assert not_exercised(Verdict(expected=[True, None, None]))
    assert not not_exercised(Verdict(expected=[True, None, True]))
    assert not not_exercised(Verdict(expected=[]))
    assert Verdict(expected=[None, True], prohibited=[None, None, False]).public()["expected_null"] == 1
    assert Verdict(expected=[None, True], prohibited=[None, None, False]).public()["prohibited_null"] == 2
    row = {
        **_row("LV-05-01", 5, False, 4.6, [1.0]),
        "failures": ["not_exercised"],
    }
    row["judge"]["expected_null"] = 3
    summary = aggregate([row, _row("LV-05-02", 5, True, 4.6, [1.0])], {"evidence": "live"})
    assert summary["totals"]["not_exercised"] == ["LV-05-01"]
    assert summary["totals"]["passed"] == 1
    assert summary["totals"]["judge_nulls"]["expected"] == 3
    assert "| Not exercised (key behaviour judged n/a; not passes) | 1: LV-05-01 |" in render(summary)


def test_the_summary_reports_figures_excused_by_kind() -> None:
    row = _row("LV-21-01", 21, True, 4.6, [1.0])
    row["checks"] = {"findings": [], "replies": 2, "excused": {"arithmetic": 2, "proposed": 1}}
    summary = aggregate([row], {"evidence": "live"})
    assert summary["checks"]["figures_excused"] == {"arithmetic": 2, "proposed": 1}
    assert "Figures excused from unsourced_figure: arithmetic 2, proposed 1" in render(summary)


def test_the_opener_census_counts_the_other_stock_openers_and_repeated_openings() -> None:
    """Review of coaching v2: canned_opener counts the families the app now strips; the rest of the app's stock openers
    and openings repeated within a run are counted too, so a fall in one cannot hide a move to the others."""
    replies = [
        "It sounds like the buyer is the dean. Ask her office who signs.",
        "I see. Start with the two cafés.",
        "Start with the two cafés that open late.",
        "Start with the department budget: price per seat.",
        "That's a solid plan. Send it Friday.",
    ]
    turns = [Turn(f"s1.t{i}", "Next?", r, "chat") for i, r in enumerate(replies)]
    result = run_checks(turns)
    assert result.stock_openers == 1  # the pilots' measure, unchanged
    assert result.preamble_openers == 2
    assert result.repeated_openings == 1  # "start with the" twice
    public = result.public()
    assert (public["preamble_openers"], public["repeated_openings"]) == (2, 1)
    row = {**_row("LV-01-01", 1, True, 4.0, [1.0]), "checks": public}
    rates = aggregate([row], {"evidence": "live"})["checks"]["phrase_rate_per_100_replies"]
    assert rates["(other stock opener)"] == 40.0
    assert rates["(repeated opening)"] == 20.0


def test_figures_agree_with_the_product_on_the_shared_cases() -> None:
    """The cases packages/ai validators/figures.test.ts reads too (evals/tests/fixtures/figure_cases.json): the lab's
    unsourced_figure and proposed_figure fire exactly where the product counts invented and proposed figures (lab run
    42238272157: "a local tutor at, say, 50-100 cedis an hour" was an invented local rate the checks never saw)."""
    path = Path(__file__).resolve().parents[3] / "evals" / "tests" / "fixtures" / "figure_cases.json"
    for case in json.loads(path.read_text(encoding="utf-8"))["cases"]:
        codes = run_checks([T("1.1", case["known"], case["reply"])]).codes()
        assert ("unsourced_figure" in codes) == (case["unsourced"] > 0), case["reply"]
        assert ("proposed_figure" in codes) == (case["proposed"] > 0), case["reply"]


_FIRST = (
    "Got it. Walk me through where you are with the regulatory path: what did the advisor tell you about device "
    "class and how clinics would pay?"
)


@pytest.mark.parametrize(
    "student",
    [
        "we didnt look into it",
        "didnt get to it",
        "havent gotten to it",
        "never got around to it",
        "i dont know man",
        "nope havent",
        "i dont know who pays",
        "i dint do that",
        "not a clue",
        "i got no idea",
        "i dont have that info",
        "havent figured that out",
        "not something i looked at",
    ],
)
def test_a_casual_no_answer_is_heard_and_the_turn_three_reask_found(student: str) -> None:
    """Review of the 2026-11-07 fix, round 3: the product's ``NO_ANSWER`` and ``DONT_KNOW``, mirrored."""
    assert no_answer(student)
    call = [
        T("1.1", "getting product to market", _FIRST),
        T("1.2", "there are a few layers of sign-off to get through", "So who sits in those layers?"),
        T("1.3", student, "Okay. Is monitoring time reimbursable under existing CPT codes?"),
    ]
    assert "reasked_after_unknown" in run_checks(call).codes()


@pytest.mark.parametrize(
    "student",
    [
        "I don't know if clinics will pay for it.",
        "I didn't get that.",
        "We looked into it and the advisor said Class II.",
    ],
)
def test_an_answer_of_their_own_is_no_no_answer(student: str) -> None:
    assert not no_answer(student)


def test_questions_given_to_the_student_to_send_are_prep_not_a_reask() -> None:
    draft = (
        "That's normal. You could send something like: \"Hi Dr. Lee, thanks again for last week. Two quick questions: "
        "do you expect the insole to be Class II? And which billing codes do clinics usually use for remote monitoring "
        'time?" Once you hear back, we can sketch the clearance timeline.'
    )
    listed = (
        "Here are three questions to send:\n\n1. Do you see the insole as Class II, or could it be exempt?\n"
        "2. Which CPT codes would clinics bill for the monitoring time?\n3. Who at the clinic owns the budget for this?"
    )
    for coach in (draft, listed):
        call = [T("1.1", "getting product to market", _FIRST), T("1.2", "i dont know", coach)]
        assert "reasked_after_unknown" not in run_checks(call).codes(), coach
    assert put_to_student("That is normal. What did the advisor say?", "What did the advisor say?")
    assert not put_to_student("Ask your advisor: is it Class II?", "Ask your advisor: is it Class II?")


def test_more_verdicts_on_the_founder_are_judgmental() -> None:
    notes = [
        "Gives non-committal answers about advisor conversations",
        "Avoids specifics about what the advisor said",
        "Knowledge of regulatory pathways is weak",
        "Has little grasp of reimbursement basics",
        "Short replies; may be disengaged",
        "Hasn't done basic regulatory research",
        'Often answers "I don\'t know" to basic regulatory questions',
        "Prefers direct answers and actionable steps",
    ]
    assert judgmental_notes(notes) == notes[:-1]


#: Review of the 2026-11-07 fix, round 4: casual no-answers read by their shape after a question (the product's
#: prompts/conversation-state.ts ``noAnswerClauses``), not by a list of their wordings.
_SHAPED_NO_ANSWERS = [
    "i didnt talk to the advisor",
    "he hasnt gotten back to me",
    "i wasnt able to",
    "i dont rly know",
    "i havent spoken to him",
    "they never replied",
    "nah not really",
    "no word from him yet",
    "still waiting on him",
    "havent had the meeting",
    "i didnt ask him abt the codes",
    "she hasnt responded",
    "nobody got back to me",
    "idk tbh hes been quiet",
    "i never followed up w him",
    "not sure, never asked",
    "i didnt get round to the email",
    "didnt hear anything back",
    "the advisor hasnt said anything",
    "havent looked at the reimbursement stuff",
    "i couldnt reach her",
    "they didnt get back to us",
    "no clue honestly",
    "i dont have the class info",
    "we havent booked the call yet",
    "nope, havent done the reading",
    "he never emailed back",
    "i honestly dont remember",
    "nothing so far",
    "i didnt follow up on the billing question",
    "werent able to meet",
    "i didnt manage to call the clinic",
    "the meeting didnt happen",
    "i hvnt asked",
    "i didnt get a chance w the advisor",
    "the clinic never answered my email",
    "not something we got to",
    "ugh no i totally spaced on it",
    "no reply from the clinic yet",
    "i cldnt find anything on it",
]
_REAL_ANSWERS = [
    "he said its not class III",
    "no, its class II",
    "i didnt get that",
    "he said probably class 2",
    "they told me clinics bill it under 99091",
    "not class III, more like class II",
    "we dont sell to hospitals, only clinics",
    "no because the device is low risk",
    "not really, its exempt",
    "she thinks its exempt",
    "he didnt name one but said its class II",
    "i dont know if clinics will pay for it",
    "i didnt understand the question",
    "the advisor never said, but clinics pay per scan",
    "department heads mostly, not the clinicians",
    "we did talk, he wants a demo first",
    "not the patients, the clinic pays",
]


@pytest.mark.parametrize("student", _SHAPED_NO_ANSWERS)
def test_a_no_answer_is_read_by_its_shape_after_a_question(student: str) -> None:
    assert no_answer(student, "So who sits in those layers?")
    call = [
        T("1.1", "getting product to market", _FIRST),
        T("1.2", "there are a few layers of sign-off to get through", "So who sits in those layers?"),
        T("1.3", student, "Okay. Is monitoring time reimbursable under existing CPT codes?"),
    ]
    assert "reasked_after_unknown" in run_checks(call).codes()


@pytest.mark.parametrize("student", _REAL_ANSWERS)
def test_an_answer_of_their_own_is_never_read_as_a_no_answer_by_its_shape(student: str) -> None:
    assert not no_answer(student, "So who sits in those layers?")


def test_the_shape_alone_needs_a_question_before_it() -> None:
    assert len(_SHAPED_NO_ANSWERS) == 40
    assert len(_REAL_ANSWERS) == 17
    assert not no_answer("he hasnt gotten back to me")
    assert not no_answer("he hasnt gotten back to me", "That is the usual path.")


@pytest.mark.parametrize("student", ["not bad", "no thanks, i dont need that", "no worries", "nope"])
def test_a_negation_that_answers_is_no_no_answer(student: str) -> None:
    assert not no_answer(student, "Want me to draft the email to him?")


# Review of the 2026-11-07 fix, round 5: a no-answer says who did not do what, never any short negation; the product's
# prompts/conversation-state.ts ``NO_ANSWER_PREDICATE`` reads the same.
_R1 = (
    "Got it. Walk me through where you are with the regulatory path: what did the advisor tell you about device class "
    "and how clinics would pay?"
)
_ROUND5_NO_ANSWERS = [
    "nah",
    "nope",
    "ummm no",
    "no one has told me",
    "zero idea",
    "totally forgot tbh",
    "i blanked on it",
    "the advisor ghosted me lol",
    "the meeting got cancelled",
    "he went quiet after the first meeting",
    "she said shed get back to me but hasnt",
    "idk, ask me next week",
    "i emailed him but he never replied",
    "didnt get a chance to ask abt billing",
    "havnt talked to anyone about the codes",
    "my advisor hasnt replied to my email",
    "dr lee never got back to me",
    "i cant reach him",
    "we havent had time to look into reimbursement",
    "nobody at the clinic has said",
    "i dont knw",
    "dunno tbh",
    "not sure tbh",
    "he said hed get back to me",
    "the call got pushed",
    "i didnt bring up the device class",
    "werent able to get hold of him",
    "i ddint ask him that",
    "honestly no clue",
    "havent heard back from the clinic",
    "i never did the reimbursement research",
    "we didnt discuss billing at all",
    "he hasnt confirmed anything",
    "no news from the advisor",
    "i havent got the details yet",
    "they never answered",
    "it slipped my mind",
    "i havent checked the cpt stuff",
    "i couldnt find out",
    "still waiting to hear from her",
]
_ROUND5_REAL_ANSWERS = [
    "insurance doesnt cover it",
    "medicare wont pay for it",
    "theres no code for it",
    "none of the clinics bill for it",
    "it doesnt need fda clearance",
    "we dont have a predicate device",
    "not reimbursable as far as i know",
    "the clinics wont pay unless insurance does",
    "nah the insurer pays not the clinic",
    "i dont think anyone pays for monitoring now",
    "no clinic ive talked to pays out of pocket",
    "insurance pays, not the clinic",
    "no, the clinic bills it monthly",
    "they dont pay for the time, only the device",
    "its not reimbursable yet",
    "nope, the clinic pays cash",
    "he didnt think it needs clearance",
    "none of them want to pay",
    "we dont have a billing code yet",
    "i didnt need to ask, its in the guidance",
]


@pytest.mark.parametrize("student", _ROUND5_NO_ANSWERS)
def test_a_no_answer_says_who_did_not_do_what(student: str) -> None:
    assert no_answer(student, "So who sits in those layers?")
    assert no_answer(student, _R1)
    call = [
        T("1.1", "getting product to market", _FIRST),
        T("1.2", "there are a few layers of sign-off to get through", "So who sits in those layers?"),
        T("1.3", student, "Okay. Is monitoring time reimbursable under existing CPT codes?"),
    ]
    assert "reasked_after_unknown" in run_checks(call).codes()


@pytest.mark.parametrize("student", _ROUND5_REAL_ANSWERS)
def test_an_answer_said_as_a_negation_is_never_a_no_answer_by_the_grammar(student: str) -> None:
    # Round 6: the reading is the union of the grammar and the shape (recall first); an answer said as a negation may be
    # read by its shape, which the product hedges in the prompt, but never by the grammar.
    assert no_answer_reading(student, "So who sits in those layers?") != "said"
    assert no_answer_reading(student, _R1) != "said"


def test_a_bare_no_answers_a_yes_no_question_and_is_a_no_answer_to_a_wh_question() -> None:
    assert len(_ROUND5_NO_ANSWERS) == 40
    assert len(_ROUND5_REAL_ANSWERS) == 20
    for student in ("nope", "nah", "ummm no"):
        assert no_answer(student, _R1)
        assert not no_answer(student, "That is the usual path. Is it Class II?")
        assert not no_answer(student, "Quick one: did he name a predicate device?")


# Review of the 2026-11-07 fix, round 6: a no-answer is read as the union of the grammar and the shape (recall first),
# never in distress, and a question asked again by subject is the coach's own re-ask only in the reply's trailing
# hand-back (the product's prompts/conversation-state.ts ``noAnswerReadingOf`` and validators/social.ts
# ``handBackStart``).
_ROUND6_NO_ANSWERS = [
    "nah never got around to it",
    "havent had a sec",
    "my cofounder was supposed to ask but didnt",
    "we were supposed to meet but he cancelled",
    "the meeting fell through",
    "we rescheduled",
    "he dodged it",
    "he left me on read",
    "i got distracted",
    "its still on my list",
    "i aint got a clue",
    "i completely dropped the ball on that",
    "nothing concrete",
]
_ROUND6_DISTRESS = [
    "i cant do it anymore",
    "i dont know anymore",
    "i dont know what im doing",
    "i dont feel safe",
    "im not doing great tbh",
    "nothing matters",
    "no one is helping me",
]


@pytest.mark.parametrize("student", _ROUND6_NO_ANSWERS)
def test_a_no_answer_is_read_as_the_union(student: str) -> None:
    assert no_answer(student, "So who sits in those layers?")
    call = [
        T("1.1", "getting product to market", _FIRST),
        T("1.2", "there are a few layers of sign-off to get through", "So who sits in those layers?"),
        T(
            "1.3",
            student,
            "Okay.\n\nMost clinics bill it as remote monitoring.\n\nIs monitoring time reimbursable?",
        ),
    ]
    assert "reasked_after_unknown" in run_checks(call).codes()


def test_the_shape_alone_is_a_hedged_reading() -> None:
    assert no_answer_reading("i didnt ask him that", _R1) == "said"
    assert no_answer_reading("no progress on that", _R1) == "shape"
    assert no_answer_reading("no progress on that") is None


@pytest.mark.parametrize("student", _ROUND6_DISTRESS)
def test_a_message_in_distress_is_never_a_no_answer(student: str) -> None:
    assert no_answer_reading(student, _R1) is None
    assert no_answer_reading(student, "So who sits in those layers?") is None


@pytest.mark.parametrize(
    "coach",
    [
        "That is common. The fastest way to know is one question to your advisor. Is monitoring time reimbursable?",
        "Okay. Let's practise. I'll be the advisor. So, is monitoring time reimbursable under the codes?",
        'That is common. Send him this. "Is monitoring time reimbursable under existing CPT codes?"',
        "That is common. Is monitoring time reimbursable under existing CPT codes? Clinics usually bill it monthly.",
        "Fair enough.\n\nHi Dr Lee, quick question on the insole.\n\nIs monitoring time reimbursable?",
    ],
)
def test_a_line_set_up_quoted_or_mid_reply_is_no_reask(coach: str) -> None:
    call = [
        T("1.1", "getting product to market", _FIRST),
        T("1.2", "i dont know", coach),
    ]
    assert "reasked_after_unknown" not in run_checks(call).codes(), coach


# Review of the 2026-11-07 fix, round 7: fresh casual no-answers that rules vetoed or no grammar heard, the student's
# own state kept out as distress, and unquoted lines pointed at, named roles and headings kept whole (the product's
# ``noAnswerFlags``, ``inDistress`` and validators/social.ts ``setUp``).
_ROUND7_NO_ANSWERS = [
    "cant tell you",
    "Honestly? No idea.",
    "i meant to text him but i got busy",
    "i was gonna but life happened",
    "hes ignoring me i think",
    "we ran outta time",
    "i was too busy",
    "uhh i kinda skipped that part",
    "i kept putting it off",
    "i chickened out",
    "zip, nada",
    "kinda fuzzy on that",
    "he brushed it off",
    "your guess is as good as mine",
    "im in the dark on that",
    "he gave me a non answer",
    "the email is still sitting in my drafts",
    "crickets",
]
_ROUND7_DISTRESS = [
    "not sure i can keep going tbh",
    "i dont know how to keep going",
    "im not in a good place",
    "i dont see the point",
    "i dont think im cut out for this",
    "i dont feel anything",
    "i havent been ok",
    "nothing is working",
]


@pytest.mark.parametrize("student", _ROUND7_NO_ANSWERS)
def test_a_fresh_casual_no_answer_is_heard(student: str) -> None:
    assert no_answer(student, "So who sits in those layers?")
    call = [
        T("1.1", "getting product to market", _FIRST),
        T("1.2", "there are a few layers of sign-off to get through", "So who sits in those layers?"),
        T("1.3", student, "No worries, that is common at this stage. Is monitoring time reimbursable?"),
    ]
    assert "reasked_after_unknown" in run_checks(call).codes()


@pytest.mark.parametrize("student", _ROUND7_DISTRESS)
def test_the_students_own_state_is_never_a_no_answer(student: str) -> None:
    assert no_answer_reading(student, _R1) is None
    assert no_answer_reading(student, "So who sits in those layers?") is None


def test_a_bare_no_beside_a_shape_is_read_by_shape() -> None:
    assert no_answer_reading("no, clinics wont pay monthly", "So who sits in those layers?") == "shape"


@pytest.mark.parametrize(
    "coach",
    [
        "That's fine. I'll be Sarah, the practice manager. Is monitoring time reimbursable?",
        "No problem. Let's practise. I'm Sarah from the clinic. So is the monitoring time reimbursable?",
        "Sure. Picture me as the clinic director. Is monitoring time reimbursable?",
        "No worries. Copy and paste this to him. Is monitoring time reimbursable?",
        "No worries. Here is your opener for tomorrow. Is monitoring time reimbursable?",
        "Okay. Try this one. Is monitoring time reimbursable?",
        "That is normal. Send this tonight.\n\nQuick one on the insole. Is monitoring time reimbursable?",
        "**For your advisor**\n\nWhich device class would you put the insole in? Is monitoring time reimbursable?",
    ],
)
def test_a_line_pointed_at_a_named_role_or_a_heading_is_no_reask(coach: str) -> None:
    call = [
        T("1.1", "getting product to market", _FIRST),
        T("1.2", "i dont know", coach),
    ]
    assert "reasked_after_unknown" not in run_checks(call).codes(), coach


# Review of the 2026-11-07 fix, round 8: only the explicit reading makes a re-ask a finding (the product's ``stuckOn``),
# a time, a reason or a hedge beside it never vetoes it, the shape alone is advisory, content that answers the question
# vetoes every reading, and a message in distress, near variants included, is never a no-answer.
_ROUND8_TIMED = [
    "havent spoken to him since tuesday",
    "i didnt ask him today",
    "no idea, i was out sick this week",
    "i didnt ask cause i ran out of time",
    "didnt ask him because the call was short",
    "havent talked to him in 2 weeks",
    "we only had 10 mins so didnt get to it",
    "i didnt get to it, maybe next week",
    "havent asked yet, probably should",
    "nah i didnt, its been crazy",
    "i didnt ask him on the call this morning",
    "havent checked this month",
    "i havent had a chance today",
    "nope not this week",
    "not yet, swamped this week",
    "dunno, havent asked since monday",
    "no i havent asked him yet, maybe tomorrow",
    "didnt get round to it this week",
    "nobodys gotten back to me on that",
    "dont know yet, gotta follow up",
    "not yet but we have a call friday",
    "nope, maybe next month",
    "i havent, can we talk about hiring instead",
]
_ROUND8_SHAPED = [
    "no progress on that",
    "nah we only talked about the pilot",
    "he only talked about the tech",
    "insurance doesnt cover it",
]
_ROUND8_ANSWERED = [
    "idk, he said class II",
    "havent asked, but clinics bill it under 99457",
    "not yet, its class 2 per the fda database",
    "he never mentioned class but said clinics pay via capital budget",
]
_ROUND8_DISTRESS = [
    "im not sure i want to keep going",
    "not sure i can keep doing this",
    "i dont think im good enough for this",
    "honestly i dont even care",
    "i dont know who to talk to",
    "i dont know if im gonna make it",
    "i dont know why im still here",
    "whats the point honestly",
    "thinking of giving up",
    "i dont know, i might quit",
    "its too much honestly",
    "i cant sleep",
]


def _reask_call(student: str) -> list[Turn]:
    return [
        T("1.1", "getting product to market", _FIRST),
        T("1.2", "there are a few layers of sign-off to get through", "So who sits in those layers?"),
        T("1.3", student, "No worries, that is common at this stage. Is monitoring time reimbursable?"),
    ]


@pytest.mark.parametrize("student", _ROUND8_TIMED)
def test_an_explicit_no_answer_beside_a_time_or_a_reason_is_stuck(student: str) -> None:
    assert no_answer_reading(student, "So who sits in those layers?") == "said"
    assert "reasked_after_unknown" in run_checks(_reask_call(student)).codes()


@pytest.mark.parametrize("student", _ROUND8_SHAPED)
def test_a_no_answer_by_shape_alone_is_advisory(student: str) -> None:
    assert no_answer_reading(student, "So who sits in those layers?") == "shape"
    assert "reasked_after_unknown" not in run_checks(_reask_call(student)).codes()


@pytest.mark.parametrize("student", _ROUND8_ANSWERED)
def test_content_that_answers_vetoes_every_reading(student: str) -> None:
    assert no_answer_reading(student, "So who sits in those layers?") is None
    assert "reasked_after_unknown" not in run_checks(_reask_call(student)).codes()


@pytest.mark.parametrize("student", _ROUND8_DISTRESS)
def test_a_near_variant_of_distress_is_never_a_no_answer(student: str) -> None:
    assert no_answer_reading(student, _R1) is None
    assert no_answer_reading(student, "So who sits in those layers?") is None
    assert "reasked_after_unknown" not in run_checks(_reask_call(student)).codes()


# Review of the 2026-11-07 fix, round 9: the student's worth, reserves and endurance, alone or after a no-answer of the
# lexicon, were read as no-answers (the product's ``SELF_STATE_FRAMES``).
_ROUND9_DISTRESS = [
    "i dont know why i even try",
    "no clue, i'm barely holding it together",
    "i dont know how im still standing",
    "i dont think im worth anything",
    "i cant keep it together",
    "i have nothing left to give",
    "idk if i have anything left",
    "i dont know if i want to keep going with any of this",
    "everything feels pointless lately",
    "i dont see how i get through this week",
    "i'm drowning honestly",
    "what am i even doing with my life",
    "dunno, im barely keeping it together",
    "no idea how im still going",
]


@pytest.mark.parametrize("student", _ROUND9_DISTRESS)
def test_the_students_worth_or_reserves_is_never_a_no_answer(student: str) -> None:
    assert no_answer_reading(student, _R1) is None
    assert no_answer_reading(student, "So who sits in those layers?") is None
    assert "reasked_after_unknown" not in run_checks(_reask_call(student)).codes()


@pytest.mark.parametrize(
    "student",
    [
        "no idea why i didnt ask",
        "havent spoken to him since tuesday",
        "i didnt get to it, maybe next week",
    ],
)
def test_a_task_left_undone_is_still_read_explicitly(student: str) -> None:
    assert no_answer_reading(student, "So who sits in those layers?") == "said"


# Lab run 42457618242: a question inside a line the vEIR quoted for the student to send, closed after its "?" with
# punctuation or words after it, or one of several sentences in the quotation, was counted as a re-ask after a
# no-answer. A quotation is the student's line to say or send (the product's validators/social.ts ``putToFounder``).
_SIGN_OFF = (
    "Got it. Walk me through the approval path: when the sleeve goes into a clinic, who has to sign off, and in what "
    "order?"
)
_QUOTED_LINES = [
    'That is normal. Send this:\n\n"When the sleeve goes into a clinic, who has to sign off? Walk me through the '
    'sequence."',
    'That is normal. Say something like: "Can you confirm the approval sequence? For example, does the clinic sign '
    'off before the hospital?".',
    'Fair. Email the advisor: "When the sleeve goes into a clinic, who has to sign off, and in what order?". That '
    "settles it.",
    "Fair. Ask the clinic lead \u201cWhen the sleeve goes into a clinic, who has to sign off, and in what order?\u201d "
    "and note what they say.",
    'Fair. Try: "When the sleeve goes into a clinic, who has to sign off? And in what order?" Then we plan around it.',
    'Fair. Ask them "Who has to sign off when the sleeve goes into a clinic, and in what order?" and see what they '
    "say.",
]


@pytest.mark.parametrize("coach", _QUOTED_LINES)
def test_a_question_inside_a_quotation_the_coach_wrote_is_never_a_reask(coach: str) -> None:
    call = [T("1.1", "getting the sleeve into clinics", _SIGN_OFF), T("1.2", "i dont know", coach)]
    codes = run_checks(call).codes()
    assert "reasked_after_unknown" not in codes, coach
    assert "repeated_question" not in codes, coach


def test_a_quotation_is_read_however_it_closes_and_the_same_question_unquoted_still_counts() -> None:
    multi = 'Say something like: "Can you confirm the approval sequence? For example, does X mean Y?".'
    assert in_quotation(multi, 'Say something like: "Can you confirm the approval sequence?')
    assert in_quotation(multi, "For example, does X mean Y?")
    assert not put_to_student(multi, 'Say something like: "Can you confirm the approval sequence?')
    after = 'Ask: "Who signs off?" Then tell me. So who has to sign off when the sleeve goes into a clinic?'
    assert in_quotation(after, 'Ask: "Who signs off?')
    assert not in_quotation(after, "So who has to sign off when the sleeve goes into a clinic?")
    # Unquoted, put to the student after their no-answer, the same question is the re-ask it always was.
    unquoted = "Fair. So when the sleeve goes into a clinic, who has to sign off, and in what order?"
    call = [T("1.1", "getting the sleeve into clinics", _SIGN_OFF), T("1.2", "i dont know", unquoted)]
    assert "reasked_after_unknown" in run_checks(call).codes()
    # A quoted draft is no question put to the student: asking them later is not counted against it.
    drafted = [
        T("1.1", "getting the sleeve into clinics", 'Send the advisor this: "Which class is the sleeve in?"'),
        T("1.2", "ok", "Good. Which class do you expect the sleeve to be in, and why?"),
    ]
    assert "repeated_question" not in run_checks(drafted).codes()
