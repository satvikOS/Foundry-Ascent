# Architecture decision records

Decisions that shape Foundry Ascent V1, in [MADR](https://adr.github.io/madr/) form: context (with the
blueprint section it comes from), the options weighed, the decision, its consequences, how compliance is
confirmed, and the trigger that reopens it. The [system design](../system-design.md) is the build
specification; where it deviates from the blueprints in [`docs/blueprints/`](../../blueprints/), the
deviation and its reason live here. The system design cites these as `ADR-001` … `ADR-017`; ADR-0018 and
ADR-0019 (2026-10-16) and the revision of ADR-0010 come from the owner's acceptance bar for knowledge
pools, the console redesign and voice calls; ADR-0020 (2026-10-17) and ADR-0021 (2026-11-05) from the
owner's decisions on how the vEIR presents itself, ending with Thomas, an AI mentor persona.

Blueprints: **01** Capstone proposal and scope · **02** Product and operating blueprint · **03** Technical
architecture specification · **04** Executive proposal · **05** Global university partnership and platform
blueprint.

| ADR                                                           | Decision                                                                                                                                                                    | Status                                       | Blueprint               |
| ------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------- | ----------------------- |
| [0001](0001-own-the-brain-provider-adapters.md)               | Own orchestration, memory, evidence and policy; every model or media vendor sits behind an adapter (AWS service adapters in the API runtime)                                | Accepted (amended 2026-10-16)                | 03 ADR-001              |
| [0002](0002-single-orchestrator-deterministic-validators.md)  | One testable orchestrator with deterministic pre-classification and output validators                                                                                       | Accepted                                     | 03 ADR-002              |
| [0003](0003-typed-memory-with-approval.md)                    | Typed, source-linked venture memory; the vEIR keeps it automatically (no approval step), people correct or delete it                                                        | Accepted (amended 2026-11-05)                | 03 ADR-003              |
| [0004](0004-isolation-in-service-and-database.md)             | Venture isolation in the service layer and in PostgreSQL RLS (`app_rls`, SECURITY DEFINER helpers)                                                                          | Accepted                                     | 03 ADR-004              |
| [0005](0005-separable-persona-layers.md)                      | Persona doctrine, style, disclosure and likeness are separate, versioned, revocable layers                                                                                  | Accepted (amended 2026-10-16)                | 03 ADR-005              |
| [0006](0006-synthetic-and-authorized-data-only.md)            | Synthetic, public or expressly authorized data only                                                                                                                         | Accepted                                     | 03 ADR-006              |
| [0007](0007-text-mode-complete-path.md)                       | Text mode is the complete V1 product path                                                                                                                                   | Accepted                                     | 03 ADR-007              |
| [0008](0008-high-risk-education-and-escalation.md)            | High-risk topics get educational framing plus structured human escalation                                                                                                   | Accepted                                     | 03 ADR-008              |
| [0009](0009-typescript-product-python-evals-rust-deferred.md) | TypeScript product, Python evals/ops; Rust deferred to a future realtime gateway                                                                                            | Accepted (reconciles 03 vs 05)               | 03 ADR-009, 05 §12      |
| [0010](0010-realtime-webrtc-deferred.md)                      | Voice calls via browser-direct Amazon Transcribe, signed validated speech units and Amazon Polly (neural); avatar vendors later behind `AvatarProvider`; camera off         | Accepted (revised 2026-10-16)                | 03 ADR-010              |
| [0011](0011-aurora-serverless-postgres-data-api.md)           | Aurora Serverless v2 PostgreSQL (pgvector, FTS, RLS) via Data API, scale to zero; SQS + Lambda instead of Temporal                                                          | Accepted (deviation)                         | 03 ADR-011, §24         |
| [0012](0012-vite-tanstack-router-spa.md)                      | Vite + TanStack Router SPA instead of Next.js (its layout and route tree superseded by ADR-0019)                                                                            | Accepted (deviation)                         | 03 ADR-012, 05 §18      |
| [0013](0013-access-codes-instead-of-cognito.md)               | Access codes instead of Cognito/SSO for V1                                                                                                                                  | Accepted (deviation)                         | 03 §8                   |
| [0014](0014-bedrock-models-luna-nova-titan.md)                | Nova 2 Lite primary (`us.` profile) with the `global.` profile as fallback, Titan embeddings; GPT-6 Luna gated by AWS and disabled behind `models.luna.enabled`             | Accepted (amended by 0022, 0024, 0025, 0026) | 03 §24                  |
| [0015](0015-cost-guardrails.md)                               | Cost guardrails: permissions boundary, daily AI spend caps, capacity ceilings, alarms, AWS Budget                                                                           | Accepted                                     | 03 §14                  |
| [0016](0016-staged-iam-github-oidc.md)                        | Staged IAM: bootstrap user, then GitHub OIDC; permissions boundary on every role                                                                                            | Accepted                                     | 03 §8, §15              |
| [0017](0017-cloudfront-oac-lambda-function-url-streaming.md)  | CloudFront with OAC in front of a streaming Lambda Function URL                                                                                                             | Accepted                                     | 03 §11, §24             |
| [0018](0018-veir-knowledge-pools.md)                          | vEIR knowledge pools: a common pool per persona, a specific pool per venture, grown by distillation; memory kept automatically (ADR-0003); AI notes never cited             | Accepted (amended 2026-10-16)                | 02 §5, §6, §9           |
| [0019](0019-conversation-first-console-ui.md)                 | Conversation-first console: one sidebar shell for every role, the conversation as home, calls one click away                                                                | Accepted                                     | 02 §4A, §8, §11         |
| [0020](0020-veir-presence.md)                                 | vEIR presence: disclose once (a welcome stored with the person), a persistent badge, a twin that speaks as itself; first-name presentation by consent                       | Accepted (amended 2026-11-05)                | 01 F-09, 02 §8          |
| [0021](0021-thomas-mentor-persona.md)                         | Thomas: a stock-avatar mentor persona under its own name (owner-approved release of 2026-11-05), first person, honest when asked; the doctrine as how he thinks             | Accepted                                     | 02 §8, owner 2026-11-05 |
| [0022](0022-coach-on-claude-haiku.md)                         | The coach on Claude Haiku 4.5 (`us.` profile) with Nova 2 Lite behind it; background purposes on Nova 2 Lite; Bedrock prompt caching on the coach's prompt prefix           | Superseded by 0024                           | owner 2026-11-06        |
| [0023](0023-call-recordings.md)                               | Call recordings made in the browser (MediaRecorder on the call's face or presence, both voices, WebVTT captions), in a private owner-only bucket, replayed without the vEIR | Accepted                                     | owner 2026-11-06        |
| [0024](0024-coach-on-luna.md)                                 | The coach on Amazon Nova 2 Lite (`us.` profile, `global.` behind it); GPT-6 Luna prepared and switched off (one line) after the lab's run 45515468231 was refused it        | Superseded by 0025 (coach)                   | owner 2026-11-24        |
| [0025](0025-coach-on-mistral.md)                              | The coach on Mistral Large 3 (bare id, in region) with Nova 2 Lite (`us.`) behind it; every turn read first by Nova 2 Lite, its sums on gpt-oss-120b                        | Superseded by 0026 (coach)                   | owner 2026-11-26        |
| [0026](0026-coach-on-haiku.md)                                | The coach on Claude Haiku 4.5 (`us.` profile) with Nova 2 Lite (`us.`) behind it, for the showcase; the reading stays on Nova 2 Lite                                        | Accepted                                     | owner 2026-11-30        |

Since ADR-0010's revision, production calls speak with an ElevenLabs stock voice ("AI voice", Amazon Polly as
fallback and for crisis lines) and show a HeyGen LiveAvatar LITE stock face ("AI avatar") to platform admins and
people given face access, both behind its provider seams: [live voice](../../runbooks/elevenlabs-voice.md),
[face and voice](../../runbooks/avatars.md).

## Writing a new ADR

1. Copy the structure of an existing record; number it with the next free four-digit id.
2. Cite the blueprint section or incident that forces the decision, and list the options you rejected.
3. State a concrete **revisit trigger** (a measurement, an approval, a vendor change), not "later".
4. Superseding a decision: set the old record's status to `Superseded by ADR-NNNN` and link both ways.
5. Update the system design in the same pull request when the decision changes what is built.
