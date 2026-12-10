# Foundry Ascent roundtable

Foundry Ascent gives student founders a virtual entrepreneur in residence between meetings with their human EIR. Thomas helps a founder make a decision, agree on a next step and pick up the work in a later session. This discussion uses the synthetic QuietQuad venture. The [PowerPoint deck](Foundry-Ascent-Roundtable.pptx) reserves slide 7 for the demo recording.

Use the [roundtable Q&A](roundtable-qa.md) for short speaking answers to the four discussion topics.

## Getting started

Founders sign in with an access code from the program lead. The sign-in page identifies Thomas as an AI mentor. Inside the venture workspace, the founder can ask a question right away or open the optional **About you** intake in the conversation. It asks for the idea, intended customer, field of study, venture experience, weekly time and the next deadline. The founder can skip it and continue typing. [Intake card](../../apps/web/src/features/path/intake-card.tsx) · [Intake form](../../apps/web/src/features/path/intake-form.tsx)

Thomas uses the venture goal, stage, founder-reported facts and current question to adapt the reply. Weekly time and deadlines help size the next step. On return, the workspace can surface the current commitment and relevant prior context. Founders choose **Remember** or **Private** when starting a conversation. [Founder path](../architecture/founder-path.md) · [Memory policy](../architecture/adr/0003-typed-memory-with-approval.md)

## Coaching and guidance

Thomas answers the immediate question and explains how the venture's evidence bears on it. The path engine chooses one next step sized to the founder's circumstances. It can include a deadline, a completion criterion and a useful worksheet or source. Chat can show lists, tables, source chips and a stage diagram. In a call, Thomas explains the decision in spoken language. Human help is available when a decision calls for an EIR or specialist. [Founder path](../architecture/founder-path.md) · [Coaching playbook](../architecture/playbook.md) · [Human escalation](../architecture/adr/0008-high-risk-education-and-escalation.md)

**Example for discussion.** QuietQuad is testing a map of open library seats. In its synthetic record, 19% of users returned in the first trial, below the team's 25% threshold. Thomas could propose one more manual run during exam week, with the same definitions of unique and returning users. The result, sample size and whether library data is available would inform the decision to plan a two-library pilot. The team should record what it would do if the result remains below the threshold. [Synthetic venture seed](../../packages/db/src/seed)

## Continuity and progress

The platform uses a shared library of program and EIR knowledge and a separate venture record. Standard chat and calls can carry forward factual notes, relevant evidence, conversation summaries, decisions and commitments. The founder can see, edit or forget remembered items and choose a Private conversation for a one-off exchange. Venture access checks and database row-level controls limit which records can be retrieved. [Knowledge pools](../architecture/knowledge-pools.md) · [Memory policy](../architecture/adr/0003-typed-memory-with-approval.md) · [Venture isolation](../architecture/adr/0004-isolation-in-service-and-database.md)

**Your Path** displays the current stage among seven, evidence for the stage, the next action, checklist items, a due date and what counts as done. Founders can report progress from chat, finish an item or change the plan and record why. They can rate coaching replies. The program view can show aggregate ratings when its privacy threshold is met. [Founder path](../architecture/founder-path.md) · [Reply feedback](../../apps/web/src/features/chat/message-actions.tsx) · [Program portfolio](../../apps/web/src/features/program/portfolio-dashboard.tsx)

## Design challenges

**What evidence would make you advance a founder, ask for a stronger test or step in yourself?** Ask each EIR for an example and the minimum context they would need in a handoff. Use their answers to review a weekly sample of stage decisions, drafted next steps and escalations. Include two cases in that review where a founder brings a number without a source or reports progress with an overdue action.

A real student rollout needs the University's privacy review for voice and recording, confirmation of the applicable AWS AI data-use settings, and explicit authorization for any real EIR likeness or voice. Video also depends on provider availability and access settings. [Owner actions](../runbooks/owner-actions.md) · [Call recording policy](../architecture/adr/0023-call-recordings.md) · [Avatar operations](../runbooks/avatars.md)

## Pilot and business plan

The proposed first buyer is a university entrepreneurship program. Start with 8–12 Ain ventures over four weeks, a named program sponsor and a facilitator responsible for human handoffs. Measure first-session activation, second-week return, evidence-backed next steps closed, memory correction rate and EIR time per active venture. Review any critical privacy, isolation or escalation failure before expanding. Qualify one design partner after the Ain pilot. [University partnership blueprint](../blueprints/05_Foundry_Ascent_Global_University_Partnership_and_Platform_Blueprint.pdf)

The offer to test is a one-time setup fee plus an annual cohort license with an explicit usage allowance. Human EIR or specialist service hours can be priced separately. Measure willingness to pay, support workload and attributable delivery costs before setting a price. Revenue, partnership and margin assumptions require pilot validation. [University partnership blueprint](../blueprints/05_Foundry_Ascent_Global_University_Partnership_and_Platform_Blueprint.pdf)

| Four-week planning case                          | Assumption                                                |
| ------------------------------------------------ | --------------------------------------------------------- |
| Active ventures                                  | 12                                                        |
| Sessions and turns                               | 4 sessions per venture and 6 coaching turns per session   |
| Model volume                                     | 288 coaching turns                                        |
| Model cost at the planning rate of $0.012–$0.016 | $3.46–$4.61 total                                         |
| Model cost at the observed lab rate of $0.01892  | $5.45 total if the same rate holds across all 288 turns   |
| Other delivery costs                             | Hosting, speech, video, storage, facilitator and EIR time |

These are USD model-use scenarios. A live account-level Cost Explorer export for November and December month to date was reviewed privately. Model inference was the largest AWS billing category in November. Vendor subscriptions and staffing need separate reconciliation. The production app meters daily AI use with platform and per-person caps. [Model configuration and planning rate](../architecture/adr/0026-coach-on-haiku.md) · [Cost controls](../runbooks/cost-controls.md) · [Sealed Cost Explorer run](https://github.com/satvikOS/Foundry-Ascent/actions/runs/46988221185)

## Release and operating evidence

| Evidence                | Result                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| AWS release             | CloudFront served release `c6fdb641` with a healthy API. [Deploy and smoke test](https://github.com/satvikOS/Foundry-Ascent/actions/runs/46991566716) · [Live health](https://d38hejyf9iw77e.cloudfront.net/api/v1/health)                                                                                                                                                                                                                                                                                                                            |
| CDK resource inventory  | Three stacks define one CloudFront distribution, four S3 buckets, seven Lambda functions including CDK helpers, one Aurora cluster and instance, two SQS queues and seven CloudWatch alarms. [CDK](../../infra/cdk/README.md)                                                                                                                                                                                                                                                                                                                         |
| Software quality        | 167 browser tests passed with the mock model. Database integration, unit, bundle, synth, security and CodeQL checks passed. [CI](https://github.com/satvikOS/Foundry-Ascent/actions/runs/46988768825) · [Security](https://github.com/satvikOS/Foundry-Ascent/actions/runs/46988768812) · [CodeQL](https://github.com/satvikOS/Foundry-Ascent/actions/runs/46988769073)                                                                                                                                                                               |
| Live synthetic coaching | 8/14 scenarios passed across 34 turns. Citation support passed 4/4 and single-step formatting passed 30/30. One spoken reply omitted the formal next step. The figure grader flagged 87% twice for 33 returns out of 38, a valid whole-percent rounding of 86.8%. One reply repeated the rate at both precisions. Typed first token p50 was 1.81 s and full-turn p50 was 4.78 s. Both latency gates and the $0.01892-per-turn cost gate missed their targets. [Conversation lab](https://github.com/satvikOS/Foundry-Ascent/actions/runs/46991566580) |
| Merged product work     | All seven original dependency PRs landed on main. The release also corrected placeholder formatting, standalone citations and duplicate completion lines in coaching replies. [Integration PR](https://github.com/satvikOS/Foundry-Ascent/pull/64)                                                                                                                                                                                                                                                                                                    |

The screenshots use synthetic browser fixtures. The live-model run covered text and spoken response generation in the lab. A cohort pilot would provide evidence on founder outcomes, mentoring quality in the field and real call performance.
