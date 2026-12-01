# ADR-0026: The coach on Claude Haiku 4.5 for the showcase, Nova 2 Lite behind it

- **Status:** Accepted on 2026-11-30. It supersedes [ADR-0025](0025-coach-on-mistral.md) for the coach: the coach is
  Claude Haiku 4.5, not Mistral Large 3. ADR-0025's reading stands: every turn is read first by Nova 2 Lite. ADR-0024's
  Luna half stands as it is: prepared, off, one line. It amends [ADR-0014](0014-bedrock-models-luna-nova-titan.md).
- **Date:** 2026-11-30
- **Deciders:** Platform owner. Decision of **2026-11-30**, for the showcase a week later: "dont compare use haiku. we
  know haiku is superior only costly, but for showcase i think its better as luna 6 is not working".
- **Basis:** the owner's judgement of the coach's quality for a showcase. GPT-6 Luna is still refused to the account
  (ADR-0024), and Claude Haiku 5.5 is refused to it too. No new lab comparison was asked for.

## Context and problem statement

Under ADR-0025 the coach writes on Mistral Large 3. The platform is shown to an audience in a week. The owner judges
Claude Haiku 4.5 the better writer of the models the account may call, and knows it costs more. The coach is
configuration: `models.primary` in `infra/cdk/config/production.json`.

## Decision

0. **Production's coach is Claude Haiku 4.5**: `models.primary` `us.anthropic.claude-haiku-4-5-20251001-v1:0` (its US
   inference profile, through Converse), `models.fallback` `us.amazon.nova-2-lite-v1:0` (another provider's model,
   already granted and quick, so an outage of one does not take both). The background route (Nova 2 Lite `us.` then
   `global.`), the reading (`models.understand`: Nova 2 Lite, its sums too), the embeddings and the spend caps do not
   change. Mistral Large 3 is no longer an app model and its grant goes; it stays a lab candidate.

1. **Prompt caching is on for it.** The gateway marks the coach's unchanging prompt prefix with cache checkpoints for
   Claude Haiku 4.5 (`packages/ai/src/gateway/nova.ts` `usesCachePoints`; `MODEL_PROMPT_CACHE` is on by default), and
   `packages/ai/src/pricing.ts` meters its cache reads at a tenth of the input rate and its writes at 1.25 times it, so
   the caps see what Bedrock bills.

2. **Permissions follow the configuration, and stay as narrow.** Haiku 4.5 is granted through its US profile in
   us-east-1 and as its foundation model in that profile's destination regions alone (us-east-1, us-east-2, us-west-2,
   from its model card: `infra/cdk/src/lib/models.ts` `GEO_DESTINATIONS`), for `bedrock:InvokeModel` and
   `bedrock:InvokeModelWithResponseStream`. No other Claude model is granted, and no Mantle permission.
   `infra/cdk/test/models.test.ts` proves these exact grants.

3. **The lab judges it with another family.** A judge is never of the coach's family, so with a Claude coach the
   live suite's judge on `auto` is Llama 4 Maverick, then Nova Premier, and the client suite's is Nova Pro, then Llama 4
   Maverick. Claude Haiku 4.5 may not be named as the judge of production's coach. The lab plans the default coach at
   Haiku's `us.` rate (USD 1.10 / 5.50 per million tokens, 10% above the list price), so its estimates are not below
   what Bedrock bills.

4. **The Luna switch is still one line**: `models.primary` `us.openai.gpt-6-luna` replaces Haiku, with Nova 2 Lite
   behind it. `models.luna.enabled` makes Luna primary with the configured primary (Haiku) behind it. Both stay off while
   AWS refuses the account Luna.

## Consequences

- Good: the coach the owner judges best for the showcase, with Nova 2 Lite, another provider's model, behind it.
- Bad: it costs more. List prices per million tokens, input / output: Claude Haiku 4.5 USD 1 / 5, Mistral Large 3
  0.50 / 1.50, Nova 2 Lite 0.30 / 2.50. With the reading on, a turn costs about USD 0.012 to 0.016.
- Neutral: the production caps are unchanged: USD 15 a day for the platform, USD 1 a day per person (about 60 Haiku
  turns a person a day). A person who reaches theirs is told coaching resumes tomorrow.
- Neutral: the decision was not measured against Mistral in the lab. The lab can still run either as an A/B arm.

## The sums too (2026-12-01)

The reading's SUMS part moves to Haiku (`models.understand.sumsModelId`); Nova 2 Lite still reads. On the lab's set 3
(16 conversations, both arms on the same release, judged by Llama 4 Maverick) the judge scored 4.70 against 4.46 with
Nova summing, in both halves, and blocking failures fell from 55 to 49 at the same cost a turn. The figures missed were
equal (22 and 22): both models misread some follow-ups, so this is not a fix for figures. Rolling it back is deleting
the one key.

## Rollback

One line in `infra/cdk/config/production.json`: set `models.primary` back to `mistral.mistral-large-3-675b-instruct`
(ADR-0025) or `us.amazon.nova-2-lite-v1:0` (ADR-0024), then deploy as usual. The permissions follow it. No data
changes.

## Revisit when

- The showcase is over: decide whether Haiku's cost per turn is worth keeping.
- The account is granted GPT-6 Luna or Claude Haiku 5.5.
- The per-person cap is reached often enough that founders lose coaching days.
