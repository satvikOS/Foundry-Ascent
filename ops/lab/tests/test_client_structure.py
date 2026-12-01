"""How the graders read a chat reply laid out with a table, a list and a drawing: a row is no fragment, words are counted
by cell, and a figure in a cell is read like any other (an invented kiln studio)."""

from __future__ import annotations

from conversation_lab.client import reading

TABLE = "| | One kiln | Two kilns |\n|---|---|---|\n| A week | $40 | $80 |\n| Waited | 2 of 14 | none yet |"
DRAWING = "```mermaid\nflowchart LR\n  A[Ask the 2 who waited] --> B{Would 1 pay more?}\n  B -->|yes| C(Rent the second kiln)\n```"


def test_a_table_is_read_by_its_cells() -> None:
    text = reading.plain(f"Not yet.\n\n{TABLE}")
    assert "|" not in text
    assert "---" not in text
    assert reading.sentences(text) == [
        "Not yet.",
        "One kiln; Two kilns.",
        "A week; $40; $80.",
        "Waited; 2 of 14; none yet.",
    ]
    assert "pipe" not in reading.words(text)


def test_a_drawing_is_read_by_its_labels() -> None:
    text = reading.plain(f"Not yet.\n\n{DRAWING}")
    assert "flowchart" not in text
    assert "-->" not in text
    assert reading.sentences(text) == [
        "Not yet.",
        "Ask the 2 who waited.",
        "Would 1 pay more?",
        "yes.",
        "Rent the second kiln.",
    ]


def test_a_figure_in_a_cell_is_a_figure() -> None:
    assert 80.0 in {f.value for f in reading.figure_list(reading.plain(TABLE))}


def test_prose_and_lists_stay() -> None:
    text = "Two things:\n\n1. Ask both.\n2. Count the free days."
    assert reading.plain(text) == text
