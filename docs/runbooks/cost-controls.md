# Runbook: cost controls

**Owner:** platform owner · **Related:** [ADR-0015](../architecture/adr/0015-cost-guardrails.md),
[ADR-0011](../architecture/adr/0011-aurora-serverless-postgres-data-api.md),
[ADR-0014](../architecture/adr/0014-bedrock-models-luna-nova-titan.md),
[ADR-0010](../architecture/adr/0010-realtime-webrtc-deferred.md) (calls),
[ADR-0018](../architecture/adr/0018-veir-knowledge-pools.md) (distillation), [kill switch](kill-switch-and-persona-suspension.md)

Target: **about $1–3 per month idle**, plus what is used: Aurora pauses after 30 idle minutes and costs $0
while paused ([below](#aurora-paused-when-idle)). AI spend is hard-capped per day. Figures are us-east-1 list
prices (AWS price list of 2026-09-11 for Polly and Transcribe); confirm on the AWS pricing pages before
relying on them.

## Where the money goes

| Component                               | Idle                                                                                                 | Under use                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | Control                                                                                                 |
| --------------------------------------- | ---------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| Aurora Serverless v2 compute            | $0 while paused (after 30 idle minutes)                                                              | about $0.06 an hour while awake (0.5 ACU), up to $0.24 an hour at 2 ACU under load; kept awake around the clock (`aurora.minCapacityAcu: 0.5`) it would be about $44 a month                                                                                                                                                                                                                                                                                                                                                                 | auto-pause after 30 idle minutes, max 2 ACU                                                             |
| Aurora storage, backups                 | ~$0.10/GB-month; backups within retention free                                                       | I/O per million requests                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | 7-day retention                                                                                         |
| Bedrock reasoning                       | $0                                                                                                   | The coach, Claude Haiku 4.5 (`us.` profile, Nova 2 Lite's `us.` profile behind it; ADR-0026, owner decision 2026-11-30): list USD 1 / 5 per million tokens in / out (Mistral Large 3 0.50 / 1.50, Nova 2 Lite 0.30 / 2.50), about USD 0.012-0.016 a turn with the reading on, its prompt prefix cached (reads at a tenth of the input rate). Nova 2 Lite reads each turn first and is the background route. GPT-6 Luna is refused to the account (`AccessDeniedException`, lab run 45515468231) and disabled (`models.luna.enabled = false`) | daily caps, turn rate limit, session turn limit                                                         |
| Bedrock embeddings (Titan v2)           | $0                                                                                                   | ~$0.02 per million tokens (a 50-page document ≈ $0.001)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | ingestion only, kill switch                                                                             |
| Distillation (worker)                   | $0: jobs exist only after someone talked                                                             | one `distill` model call per conversation version (digest, notebook, memory and lesson candidates)                                                                                                                                                                                                                                                                                                                                                                                                                                           | daily caps, kill switch                                                                                 |
| Amazon Polly (call speech)              | $0                                                                                                   | per character synthesized: neural $16, generative $30 per million (a 70-word spoken reply ≈ 420 characters ≈ $0.007 neural)                                                                                                                                                                                                                                                                                                                                                                                                                  | global cap (metered as `speech`), speech budgets per call and per day, kill switches, two alarms        |
| Amazon Transcribe (call STT)            | $0                                                                                                   | billed per second while the browser's stream is open (silence included); the app meters the reported microphone time at $0.024 a minute                                                                                                                                                                                                                                                                                                                                                                                                      | global cap (as reported), minute caps, AWS's stream quota, the AWS Budget, `speech.enabled` (see below) |
| Lambda (ARM; API 1,769 MB, worker 1 GB) | $0                                                                                                   | fractions of a cent per turn                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | no reserved concurrency (see below); ≤ 2 pollers (worker); spend caps                                   |
| Secrets Manager                         | $0.40/month (one secret)                                                                             | —                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | —                                                                                                       |
| CloudWatch                              | 7 alarms ≈ $0.70/month; logs per GB ingested                                                         | —                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | 30-day log retention, no content in logs                                                                |
| CloudFront, S3, SQS, SNS                | cents (free tiers)                                                                                   | cents                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | price class 100, no WAF                                                                                 |
| Not created at all                      | NAT gateway, EIP, VPC endpoints, customer KMS keys, RDS Proxy, provisioned concurrency or throughput | —                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | denied by `FoundryAscent-Boundary`                                                                      |

Reasoning before a reply (`CORE_THINK`, off) is output like any other on Nova 2 Lite ($2.75 per million on the `us.`
profile): at most 2,000 tokens more a turn (USD 0.0055), planned at 700 (USD 0.002) by the lab. It is in the `outputTokens`
Bedrock reports, so it is metered and capped as every call is.

Reading a message first (`CORE_UNDERSTAND`, on in production since ADR-0025, on Nova 2 Lite; docs/architecture/understand.md) is three more calls a turn, two where there is nothing
to count (one more where SUMS wrote a plan and no sum): together 8,700 tokens in (7,700 cached) and 400 out, measured at USD 0.0020 on
Nova 2 Lite and planned by the lab at USD 0.003; the one call they replace was measured at USD 0.0017. They are metered
as `turn`, attempts the budget cut off included, so the caps count them.

At the default global cap of **$15.00/day**, AI spend (models, embeddings, distillation and speech) is at
most ≈ $450/month, about 1,000 Haiku turns a day at about $0.012-0.016. The per-person cap is **$1.00/day** (about 60 Haiku turns a person a day) and counts a person's
models, embeddings and distillation, **not call speech** (usage purpose `speech`), so a call never ends early
on a founder's chat budget; the model spend of a call's spoken turns still counts toward it. Both kinds of
call speech count toward the global cap. Transcribe is bounded by the call-minute caps (30 per call, 60 per
person per day). Polly is bounded by speech budgets in line with them, reserved in the database before Polly
is called: a call synthesizes at most 15 characters per second it has lasted (plus 2,000 for the intro and a
reply fetched ahead), never more than 27,000 in a 30-minute call; a person's calls synthesize at most 54,000
characters a day (15 a second over the 60-minute daily cap: about $0.86 neural, $1.62 generative); and the
intro and each signed unit are synthesized once per call (whole sentences of a stored reply twice, the crisis
support message five times). A
streamed turn makes two model calls (the answer, then its annotations). On the founder path the second has a short
prompt of its own, so both are about 1.3 times the input tokens of a whole reply (the lab's fixtures, 170 turns on the
mock: 5,126 tokens for the reply and 6,310 for its fields before, 4,808 and 1,508 since 2026-11-26, medians at 4 characters a
token); with no path they are about twice (≈ $0.006 instead of ≈ $0.004 on Nova 2 Lite). A full 30-minute call meters about $0.72 of
Transcribe at the app's $0.024 a minute (AWS's price list of 2026-09-11 gives $0.01; the app's figure errs
high), plus its speech and turns.

**Transcribe is metered as the client reports it.** The API grants speech-to-text only to a live call
that passes every heartbeat check (at most 20 grants per call and 100 per person per day), and each grant
(valid 30 s) only opens a socket. Each heartbeat adds the microphone seconds the client reports (never more
than wall time plus a few seconds) to `usage_ledger` as `speech`, which the global cap and Admin → Usage see. Once open, the
browser streams straight to AWS: the minute caps, `callsEnabled` and the kill switch end the call in the
app, and a well-behaved client closes its socket, but nothing on the server can, and streams a modified
client opens beyond what it reports are not metered. AWS publishes no per-stream duration metric to alarm
on. What bounds those:

- AWS's quota of 25 concurrent streams per account in us-east-1: at most about $360 a day;
- the AWS Budget and Cost Anomaly Detection ([owner actions](owner-actions.md) §2), which see Transcribe
  by service;
- `speech.enabled: false` (a deploy), which removes the grant so no new socket opens.

## Aurora: paused when idle

Production lets Aurora pause: the owner chose this (2026-10-17) over keeping the database awake with
`aurora.minCapacityAcu: 0.5`, which costs about $44 a month.

|                             | Paused when idle (production)                                | Always on                                                                |
| --------------------------- | ------------------------------------------------------------ | ------------------------------------------------------------------------ |
| Setting                     | `aurora.minCapacityAcu: 0`, `aurora.autoPauseMinutes: 30`    | `aurora.minCapacityAcu: 0.5`                                             |
| While nobody uses it        | $0 (paused after 30 idle minutes)                            | about $44 a month at `minCapacityAcu: 0.5` (0.5 ACU × $0.12 × 730 hours) |
| While in use                | about $0.06 an hour at 0.5 ACU, up to $0.24 an hour at 2 ACU | the same                                                                 |
| First request after a pause | waits about 15–20 s (sometimes longer after days paused)     | no wait                                                                  |

Every pause costs the 30 idle minutes before it (about $0.03), so a day with one short visit costs about
$0.03–0.05 of compute. While Aurora resumes, the API holds each request up to 40 s and then answers
`503 database_resuming`; the web app retries behind a "Waking up your workspace…" banner, so nothing is
lost, only waited for.

**The wait is mostly hidden.** Opening any page of the web app (the landing page, sign-in, the app) sends
one `POST /api/v1/wake`, which runs a single `SELECT 1`: a paused cluster starts resuming while the person
reads or signs in, so the 15–20 s overlaps that instead of their first message. It answers 204 at once and
holds the API for one database round trip, never the resume. The API sends at most one such query per viewer
IP every 4 minutes and per API instance every 30 s, and none while it saw the database awake; automated
browsers and self-declared crawlers do not send it. Worst case: someone calls it at least every 30 minutes
forever and the cluster never pauses, which costs what keeping it awake costs (about $0.06 an hour, at most
about $44 a month, as with `aurora.minCapacityAcu: 0.5`). Anyone can already do that with one sign-in
attempt every 30 minutes, so the wake adds no new way to do it; the AWS Budget
([owner actions](owner-actions.md) §2) catches it.

To change it, edit `infra/cdk/config/production.json` and merge to main (the deploy applies it):

- `autoPauseMinutes` (5–1440): a longer window means fewer waits and up to $0.06 more for each extra idle
  hour before a pause; a shorter one the reverse.
- `minCapacityAcu: 0.5`: never pauses and never makes anyone wait, about $44 a month whether used or not.
  Set it back to 0 to pause again. The stack sets auto-pause only at a minimum of 0.

## Application caps (Admin → Settings)

| Setting                            | Default          | Meaning                                                                                                                                 |
| ---------------------------------- | ---------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `aiEnabled`                        | on               | Global kill switch (no model, embedding, speech or call activity when off)                                                              |
| `dailyUsdCapGlobal`                | 15.00            | Platform-wide AI spend per UTC day; reaching it returns `429 spend_cap_reached` until midnight UTC                                      |
| `dailyUsdCapPerPrincipal`          | 1.00             | Per-person AI spend per UTC day (models, embeddings, distillation; call speech is bounded by the minute caps instead)                   |
| `maxTurnsPerSession`               | 40               | Hard stop for runaway conversations                                                                                                     |
| `maxCallMinutes`                   | 30               | Longest call                                                                                                                            |
| `dailyCallMinutesPerPrincipal`     | 60               | Call minutes one person may use per UTC day                                                                                             |
| `callsEnabled`                     | on               | Voice calls (off: new calls refused, live calls end at the next heartbeat)                                                              |
| `streamingEnabled`                 | on               | Streamed replies (off: whole replies only)                                                                                              |
| `dailyUploadDocumentsPerPrincipal` | 20               | Documents one person may start uploading per UTC day; beyond it the upload is refused with `429` and `Retry-After` (until midnight UTC) |
| `dailyUploadBytesPerPrincipal`     | 52428800 (50 MB) | Upload volume one person may start per UTC day (same refusal)                                                                           |

Plus fixed limits in core configuration: 20 turns per 10 minutes per person, a separate rate limit and a
per-call turn cap for spoken turns, one live call per person, at most 3 answers in flight per person,
sign-in lockout. Every model and speech call writes `usage_ledger` (purpose, model or voice, tokens or
characters, estimated cost, principal, venture), visible in **Admin → Usage**. Prices live in
`packages/ai/src/pricing.ts` (models) and `packages/core/speech-voices.json` (speech, which also prices the
speech alarms); update them when AWS prices change so the caps stay accurate.

**Document ingestion counts against the caps.** Embedding an uploaded document is attributed to the person
who uploaded it (`documents.uploaded_by`), and the worker checks the global cap and that person's cap
before every embedding call. A document that would exceed a cap is marked **failed** with the reason
`spend_cap_reached`; nothing is embedded past the cap. The admission check and the turn insert run under
one per-person lock in one transaction, so parallel requests cannot overshoot the turn rate limit.

**Sign-in lockout and Aurora.** After the database has locked a network out (repeated invalid codes), each
API container remembers the lockout in memory and answers `429` with `Retry-After` without touching the
database or the audit log until it ends; only the first refusal per window is audited. A single anonymous
sign-in attempt from a network that is not locked out still reaches the database (checking a code needs
it), so it can resume a paused Aurora cluster.

## Infrastructure limits (`infra/cdk/config/production.json`, change by PR + deploy)

| Key                                  | Production | Effect                                                                                                                                                     |
| ------------------------------------ | ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `aurora.maxCapacityAcu`              | 2          | ceiling under load                                                                                                                                         |
| `aurora.minCapacityAcu`              | 0          | pauses when idle ($0 while paused; the first request after a pause waits about 15–20 s); `minCapacityAcu: 0.5` keeps it awake (about $44 a month, no wait) |
| `aurora.autoPauseMinutes`            | 30         | idle minutes before pausing (5–1440); used only when `minCapacityAcu` is 0                                                                                 |
| `api.reservedConcurrency`            | `null`     | none; a reservation fails the deploy on accounts whose Lambda concurrency quota is only 10                                                                 |
| `api.memoryMb`, `api.timeoutSeconds` | 1769, 60   | one full vCPU (Lambda CPU scales with memory): faster cold starts and requests ([latency](latency.md))                                                     |
| `logRetentionDays`                   | 30         |                                                                                                                                                            |
| `models.luna.enabled`                | `false`    | see [ADR-0014](../architecture/adr/0014-bedrock-models-luna-nova-titan.md#enabling-luna-later)                                                             |
| `speech.enabled`                     | `true`     | `false` removes the API's Polly and Transcribe permissions and both speech alarms                                                                          |
| `speech.engine`                      | `neural`   | `generative` costs almost twice as much per character and carries a residual risk (ADR-0010)                                                               |
| `speech.dailyAlarmUsd`               | 15         | the daily speech alarm's threshold: keep it equal to `dailyUsdCapGlobal`                                                                                   |
| `distillation.sweepEnabled`          | `false`    | keep off: a 15-minute sweep that queries Aurora stops it from pausing (ADR-0018)                                                                           |

## Alarms

All alarms publish to the SNS topic `FoundryAscent-Alarms`, which has no subscriber until the owner adds
one ([owner actions](owner-actions.md)): `FoundryAscent-Api-Errors`, `FoundryAscent-Api-Throttles`,
`FoundryAscent-Worker-Errors`, `FoundryAscent-Jobs-DLQ-NotEmpty`, `FoundryAscent-CloudFront-5xxRate`, and
two speech backstops:

- `FoundryAscent-Speech-Characters`: more than 100,000 characters synthesized by Polly in one hour (about
  $1.60 neural, at most $3 generative): a burst several full calls wide.
- `FoundryAscent-Speech-Characters-Daily`: more than the global daily cap's worth of characters in one day
  (500,000 characters, $15 at the generative price): a steady leak below the burst threshold.

Both are priced at the costliest engine any selectable voice is billed on (generative, $30 per million),
not at `speech.engine`: a persona may speak with a voice the deployment's engine lacks (Tiffany is
generative only), and Polly then bills it on the engine it has. Speech all on neural reaches the daily
alarm at about $8, below the cap; no mix of voices reaches it above the cap.

Either one means the in-app metering did not hold, or the cap was raised without updating
`speech.dailyAlarmUsd`. Check **Admin → Usage**: it has no breakdown by purpose, so speech shows as its
model rows, `polly:<engine>:<voice>` (text-to-speech) and `transcribe:streaming:en-US` (speech-to-text),
listed by their model id under "Other" in the by-model table (the last 30 days; `GET /api/v1/admin/usage`
returns the same by-day and by-model figures, no purpose). Then check the API logs; switch calls off
(`callsEnabled`) or use the kill switch if in doubt.

## Routine checks (weekly, 5 minutes)

- Cost Explorer month-to-date and last month by service: the AWS console, or the **Ops - costs (sealed)**
  workflow (Actions → Ops - costs → Run workflow from main, with your RSA public key as `public_key`, the
  base64 of its DER SubjectPublicKeyInfo). It reads cost by service and by day for this month and the last
  as the deploy role, seals it to that key and uploads it as an artifact kept 1 day; the log shows only
  counts (the repository is public). Open it with
  `pnpm --filter @foundry/api exec tsx src/scripts/insights.ts open <private.pem> <dir> <out.json>`. Each run
  costs about $0.02 (Cost Explorer bills $0.01 per request); there is no AWS forecast, because the deploy
  role has no `ce:GetCostForecast`. Or `python ops/aws/inventory.py` locally with read-only credentials.
- **Admin → Usage**: spend by day and by model (no breakdown by purpose, principal or venture; call speech
  is the `polly:*` and `transcribe:streaming:en-US` model rows); look for a model or a day out of line.
- Aurora is pausing: CloudWatch metric `AWS/RDS ServerlessDatabaseCapacity` for `foundry-ascent` should drop
  to 0 overnight:
  ```bash
  aws cloudwatch get-metric-statistics --namespace AWS/RDS --metric-name ServerlessDatabaseCapacity \
    --dimensions Name=DBClusterIdentifier,Value=foundry-ascent --statistics Maximum --period 3600 \
    --start-time "$(date -u -d '-24 hours' +%FT%TZ)" --end-time "$(date -u +%FT%TZ)"
  ```

## When Aurora does not pause

Any database call wakes the cluster and restarts the 30-minute idle timer: page opens
(`POST /api/v1/wake`, at most one query per IP every 4 minutes), signed-in users, sign-in attempts (valid or not), worker jobs (document ingestion, distillation, daily maintenance), the
deploy-time migrate resource, the deploy smoke test's sign-in check, evals runs, and the platform admin's
`GET /api/v1/admin/health`. The public `GET /api/v1/health` does **not**: it never queries the database, so
uptime monitors may poll it. Distillation jobs follow conversations (a delayed job after each turn, one at
the end), so they only run while people talk. If capacity never reaches 0:

1. Find the caller: API logs (`/aws/lambda/FoundryAscent-Api`, request ids and paths), worker logs
   (`/aws/lambda/FoundryAscent-Worker`, job types) and the jobs queue depth. Check that the
   `DistillSweep` schedule is still `DISABLED` (EventBridge Scheduler console).
2. Bots hammering `POST /api/v1/auth/sign-in`: the per-IP lockout answers without a model call, but each
   attempt still touches the database; treat a sustained stream as an incident
   ([incident response](incident-response.md)).
3. A stuck job retrying: check `FoundryAscent-Jobs-DLQ`; purge or fix the poison message.

## When a cap is hit

Founders see "Today’s AI usage limit has been reached. Coaching resumes tomorrow." (`429
spend_cap_reached`, worded in `apps/web/src/lib/api/errors.ts`). Decide deliberately: raise the cap in
**Admin → Settings** (audited) if the usage is legitimate, and then `speech.dailyAlarmUsd` to match, or
leave it and investigate (abuse, a loop, a leaked code → [incident response](incident-response.md)).

## Cost of a deploy

A deploy wakes Aurora for the migrations, and it then stays up for the 30 idle minutes after them (about 35–45
minutes at 0.5 ACU, ≈ $0.04), and runs a CloudFront invalidation (first 1,000 paths per month free).
Frequent deploys are cheap but not free.
