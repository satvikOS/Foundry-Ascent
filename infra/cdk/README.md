# Foundry Ascent infrastructure (AWS CDK v2)

TypeScript CDK app implementing [system design §10](../../docs/architecture/system-design.md#10-infrastructure-cdk-infracdk).
Region `us-east-1`, account taken from the deploying credentials. Every IAM role is created with the
`FoundryAscent-Boundary` permissions boundary (`@aws-cdk/core:permissionsBoundary` in `cdk.json`).

| Path                     | Purpose                                                                              |
| ------------------------ | ------------------------------------------------------------------------------------ |
| `config/production.json` | Deployment configuration (validated at synth by `src/config.ts`)                     |
| `src/bin/app.ts`         | CDK CLI entry (`cdk.json` → `npx tsx src/bin/app.ts`)                                |
| `src/app.ts`             | Builds the three stacks, reads context, registers cdk-nag `AwsSolutionsChecks`       |
| `src/stacks/*.ts`        | Foundation, Data and App stacks                                                      |
| `src/constructs/`        | Platform Lambda (esbuild ESM bundling), CloudFront functions and security headers    |
| `test/`                  | Vitest + `aws-cdk-lib/assertions` (no AWS credentials needed) and template snapshots |

## Stacks

### `FoundryAscent-Foundation` (termination protected)

- GitHub OIDC provider `token.actions.githubusercontent.com` (`iam.OidcProviderNative`, audience
  `sts.amazonaws.com`). If the account already has one, pass `-c githubOidcProviderArn=<arn>` to import it.
  `.github/workflows/deploy.yml` decides this on every run and passes `githubOidcProviderArn`
  automatically: only when a provider exists **and** this stack does not already manage it (first deploys
  create it, later deploys keep whichever mode they had, and CloudFormation is never asked to delete a
  provider it manages). Set the context by hand only for a local `cdk deploy`.
- Role `FoundryAscent-GitHubDeploy` (1 h sessions). Trust (`StringEquals`): `aud = sts.amazonaws.com` and
  `sub = repo:satvikOS@228056784/Foundry-Ascent@1356439229:environment:production` (no branch subject: only jobs in the
  `production` environment, whose deployment-branch rule allows `main` only).
  Permissions: `sts:AssumeRole`/`sts:TagSession` on the CDK deploy, file-publishing, image-publishing and
  lookup roles (`cdk-hnb659fds-<kind>-<account>-<region>`, never the execution role), read-only CloudFormation on
  `FoundryAscent-*` and `CDKToolkit`, `logs:FilterLogEvents`/`GetLogEvents` on `/aws/lambda/FoundryAscent*`,
  `ce:GetCostAndUsage`. Everything else happens through the CDK bootstrap roles. Its one write outside
  CloudFormation is a policy of its own, `GitHubDeployMediaKeyPolicy`: `secretsmanager:PutSecretValue` on
  `foundry-ascent/media/heygen-??????` and `foundry-ascent/media/elevenlabs-??????`, and `CreateSecret` only for those
  exact names (`secretsmanager:Name`), for **Ops - sync HeyGen key** (`.github/workflows/ops-heygen-key.yml`, which
  copies the repository secret `HEYGEN_LIVEAVATAR_API`) and **Ops - sync ElevenLabs key**
  (`.github/workflows/ops-elevenlabs-key.yml`, `ELEVENLABS_API`). Never `GetSecretValue`: it cannot read a key back
  ([avatars runbook §2](../../docs/runbooks/avatars.md#2-keys-into-aws-secrets-manager-owner-us-east-1)).
- Role `FoundryAscent-OpsInsights` (1 h sessions), trusted only by the `ops-insights` GitHub environment
  (`…:environment:ops-insights`): `lambda:InvokeFunction` on `FoundryAscent-Insights` and `logs:FilterLogEvents`
  on `/aws/lambda/FoundryAscent*`, nothing else ([platform insights](../../docs/runbooks/insights.md)).
- Outputs: `GitHubDeployRoleArn`, `GitHubOidcProviderArn`.

### `FoundryAscent-Data` (termination protected)

- VPC `10.40.0.0/16`, 2 AZs, **isolated subnets only** (no IGW, NAT, EIP or endpoints). The default security
  group is stripped of rules; rejected traffic is flow-logged to the access-log bucket.
- Aurora Serverless v2 PostgreSQL 16.13 (`foundry-ascent`): one `db.serverless` writer, 0–2 ACU,
  auto-pause after 30 idle minutes (`aurora.autoPauseMinutes`), Data API on, storage encrypted with the AWS-managed key, 7-day backups,
  deletion protection, `SNAPSHOT` on delete, `postgresql` log export (30-day log group created before the
  cluster), security group with no ingress/egress. Secret `foundry-ascent/aurora-admin` (user `foundry_admin`).
- Documents bucket: private, SSE-S3, TLS ≥ 1.2 only, unversioned, incomplete multipart uploads aborted
  after 1 day, server access logs, CORS for presigned `PUT` and `GET` (see [Design notes](#design-notes)).
- Access-log bucket (90-day expiry) for S3 server access logs and VPC flow logs.
- Jobs queue `FoundryAscent-Jobs` (SSE-SQS, visibility 720 s = 6 × worker timeout) and DLQ
  `FoundryAscent-Jobs-DLQ` (3 receives, 14-day retention), both TLS-only.
- Managed policies attached by the App stack: `DatabaseAccessPolicy` (`rds-data:*Statement`/`*Transaction`
  on the cluster, `secretsmanager:GetSecretValue` on the secret) and `DocumentsAccessPolicy`
  (`s3:Get/Put/DeleteObject` on `tenants/*`, `s3:ListBucket` limited to `tenants/`). The App stack narrows
  it per role with explicit denies (see below), so this deployed stack does not change.

### `FoundryAscent-App`

- Lambdas (Node 24, ARM64, ESM bundles with source maps, log groups with 30-day retention, roles without
  AWS managed policies):
  - `FoundryAscent-Api` (`apps/api/src/handlers/api.ts`): 1,769 MB (`api.memoryMb`: one full vCPU), 60 s, no reserved concurrency by
    default (see [Reserved concurrency](#reserved-concurrency)), Function URL `AWS_IAM` + `RESPONSE_STREAM`.
    Database policy, documents `PutObject` (presigned uploads) + `DeleteObject`, and `GetObject` on
    `tenants/*/ventures/*/documents/*` only (an explicit deny with `NotResource`: an allow-list), to sign the
    viewer's presigned GETs; `sqs:SendMessage` (the only role that enqueues jobs), Bedrock, and while
    `speech.enabled` (see [Voice calls and distillation](#voice-calls-and-distillation))
    `polly:SynthesizeSpeech` + `polly:DescribeVoices` and `transcribe:StartStreamTranscriptionWebSocket`,
    each on `*` with `aws:RequestedRegion = us-east-1`.
  - `FoundryAscent-Worker` (`worker.ts`): 1024 MB, 120 s, SQS event source (batch 5, partial batch
    failures, max 2 concurrent pollers), `JOBS_MAX_RECEIVE_COUNT=3` (the redrive count: the last delivery
    marks a document failed). Database policy, documents `GetObject` only (explicit deny on put/delete),
    Bedrock; no `sqs:SendMessage` and no `JOBS_QUEUE_URL`: the worker never enqueues.
  - `FoundryAscent-Migrate` (`migrate.ts`): 1024 MB, 10 min, `onEvent` handler of a custom-resource
    `Provider`. Database policy, Titan embeddings only. Waits up to 5 min (never more than the Lambda's
    remaining time minus 4 min) for Aurora to resume, applies migrations, seeds (owner from
    `OWNER_ACCESS_CODE_PREFIX`/`HASH`, home tenant from `HOME_TENANT_*`), then backfills Titan embeddings
    bounded by 5 000 items / 5 min; a backfill failure (e.g. Bedrock throttling) only logs counts and never
    fails the deploy. Delete is a no-op; the physical id is always `foundry-ascent-schema`.
  - `FoundryAscent-Insights` (`insights.ts`): 1024 MB, 5 min, invoked only by the ops-insights role. Database policy
    only; every read runs in a read-only transaction; content leaves it only sealed to the operator's public key
    ([platform insights](../../docs/runbooks/insights.md)).
  - Bedrock access follows the effective models (see [Models](#models)): `bedrock:InvokeModel` and
    `bedrock:InvokeModelWithResponseStream` (Converse and ConverseStream authorize through these) on the
    inference profiles in `us-east-1` (`…:inference-profile/us.amazon.nova-2-lite-v1:0` and
    `…/global.amazon.nova-2-lite-v1:0`, and the coach's, `…/us.anthropic.claude-haiku-4-5-20251001-v1:0`, ADR-0026; a model reached only
    through a geography profile whose destinations were checked is granted only where that profile routes:
    `arn:aws:bedrock:{us-east-1,us-east-2,us-west-2}::foundation-model/…`, from its Bedrock model card:
    `src/lib/models.ts` `GEO_DESTINATIONS`: Claude Haiku 4.5, the only Claude model granted), the Nova foundation model in every region
    (`arn:aws:bedrock:*::foundation-model/amazon.nova-2-lite-v1:0`, since its global profile routes anywhere), its
    region-less ARN for the global profile (`arn:aws:bedrock:::foundation-model/amazon.nova-2-lite-v1:0`) and Titan
    (a bare model served in region with no profile, as Mistral Large 3 was under ADR-0025, would be granted in `us-east-1`
    alone and no profile: `src/lib/models.ts` `IN_REGION_ONLY`) (a SUMS model of its own, `models.understand.sumsModelId`, goes to the API alone; production names Claude Haiku 4.5,
    already granted as the coach); `bedrock-mantle:CreateInference` on `*` only while GPT-6 Luna is enabled.
- `Custom::FoundryMigrations` with properties `{ version: appVersion, migrationsChecksum }`, so it runs on
  every deploy. **The API, worker and site deployments depend on it**: new code goes live only after its migrations applied,
  and a failed migration rolls the stack back before any function changes.
- Site bucket (private) and two `BucketDeployment`s of `apps/web/dist`: `assets/*` with
  `Cache-Control: public, max-age=31536000, immutable`, then everything else (incl. `index.html`) with
  `public, max-age=0, must-revalidate` and a `/*` invalidation. Both prune only their own files.
- CloudFront (price class 100, HTTP/2+3, IPv6):
  - default: S3 origin via OAC, HTTPS redirect, compression, `CachingOptimized`, viewer-request function
    that rewrites extension-less paths (not `/api`) to `/index.html`; no custom error pages, so API 4xx
    are never rewritten.
  - `/api/*`: Function URL origin via OAC, HTTPS only, `CachingDisabled`, `AllViewerExceptHostHeader`,
    all methods, no compression (keeps SSE unbuffered), 60 s origin read timeout, viewer-request
    function that sets `x-fa-viewer-ip` (from `event.viewer.ip`) and `x-fa-viewer-host`, overwriting any
    client value. The API keys its per-IP sign-in lockout on `x-fa-viewer-ip` (IPv6 per /64) and trusts
    `x-forwarded-for` only in local development.
  - Response headers policy on both: HSTS 2 years with subdomains and preload, `nosniff`,
    `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`,
    `Permissions-Policy: camera=(), microphone=(self), geolocation=()` (the microphone for voice calls, on
    this origin only) and the CSP
    `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob: https://<recordings bucket>.s3.us-east-1.amazonaws.com; font-src 'self' data:; connect-src 'self' https://<documents bucket>.s3.us-east-1.amazonaws.com https://<recordings bucket>.s3.us-east-1.amazonaws.com wss://transcribestreaming.us-east-1.amazonaws.com:8443; frame-src 'self' https://<recordings bucket>.s3.us-east-1.amazonaws.com; frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'`.
    `connect-src` names exactly the documents bucket the presigned uploads use, the call recordings bucket
    (ADR-0023: a recording's presigned uploads and its captions) and Transcribe streaming, which the call
    screen's microphone streams to (a test forbids `*` anywhere in the rendered policy); `media-src … blob:`
    lets the call screen play the speech it fetched from `/api/v1/speech`, and the recordings bucket there lets
    a founder replay their own recording through its presigned GET; `frame-src` names it too, because a download
    is saved from a hidden, sandboxed frame that loads its presigned GET (an attachment), never by navigating the
    page. The
    microphone's AudioWorklet is a same-origin static file, which `script-src 'self'` covers.
    `'unsafe-inline'` in `style-src` is only for a `<style>` element Radix injects (`src/constructs/edge.ts`).
    While `media.face.provider` is `heygen-liveavatar`, `connect-src` (and `media-src`) also name exactly the
    origins in `media.face.csp` (the vendor room's LiveKit host); with no face wired the policy is unchanged and
    the config refuses any such origin.
  - Lambda permissions for the distribution: `lambda:InvokeFunctionUrl` and (required since October 2025)
    `lambda:InvokeFunction` with `InvokedViaFunctionUrl: true`.
- EventBridge Scheduler schedules that send a fixed message (from `lambda-contract.json`) to the jobs
  queue, sharing one role with `sqs:SendMessage` on that queue only (a rule's SQS target would need a
  queue-policy statement in the Data stack):
  - `DailyMaintenance`, `rate(1 day)`: `{"type":"maintenance","task":"daily"}` (ephemeral-session expiry
    and redaction).
  - `DistillSweep`, `rate(15 minutes)`: `{"type":"distill_sweep"}`, **disabled** in production
    (`distillation.sweepEnabled: false`). Distillation runs from jobs the API enqueues (9 minutes after
    each turn, at session end) plus the daily backstop, so nothing polls a paused Aurora
    ([ADR-0018](../../docs/architecture/adr/0018-veir-knowledge-pools.md)). If enabled, the worker would
    distill idle conversations inline, a bounded number per run; a sweep older than one interval is
    dropped.
- Alarms to SNS topic `FoundryAscent-Alarms` (no subscriptions; subscribe in the console or add one later):
  API errors ≥ 1 and throttles ≥ 1 (5 min), worker errors ≥ 1, DLQ visible messages > 0, CloudFront
  `5xxErrorRate` > 5 % in 2 of 3 five-minute periods, and while `speech.enabled` two backstops for the
  in-app speech metering on Polly `RequestCharacters` for `SynthesizeSpeech`: more than 100,000 in one hour
  (`FoundryAscent-Speech-Characters`) and more than `speech.dailyAlarmUsd` worth in one day
  (`FoundryAscent-Speech-Characters-Daily`, 500,000 at $15). Both are priced at the costliest engine any
  listed voice can be billed on (generative, $30 per million), not at `speech.engine`: a persona may speak
  with a voice that lacks the deployment's engine (Tiffany is generative only). Voices and prices are read
  from `packages/core/speech-voices.json`, the file the API meters speech with (`src/lib/speech-voices.ts`).
- Outputs: `SiteUrl`, `DistributionId`, `ApiFunctionName`, `ClusterArn`, `SecretArn`, `DocumentsBucket`, `RecordingsBucket`,
  `JobsQueueUrl`, `AlarmTopicArn`.

Runtime environment (runtime contract). The names come from
[`apps/api/lambda-contract.json`](../../apps/api/lambda-contract.json), the single source of truth shared with
the API (its bundle check starts each handler with exactly these variables); synth fails if a value is missing:

| Function | Variables                                                                                                                                                                                                                                           |
| -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| all      | `APP_ENV=production`, `APP_VERSION`, `LOG_LEVEL=info`, `DB_DRIVER=dataapi`, `DB_CLUSTER_ARN`, `DB_SECRET_ARN`, `DB_NAME=foundry`, `MODEL_PROVIDER=bedrock`, `MODEL_*_ID`, `BEDROCK_REGION`, `HOME_TENANT_SLUG`, `NODE_OPTIONS=--enable-source-maps` |
| api      | `DOCUMENTS_BUCKET`, `JOBS_QUEUE_URL`, `DB_RESUME_BUDGET_MS=40000`, `SPEECH_ENABLED=true`, `SPEECH_ENGINE=neural`; `SITE_ORIGIN` only with a custom domain                                                                                           |
| worker   | `DOCUMENTS_BUCKET`, `JOBS_MAX_RECEIVE_COUNT=3`                                                                                                                                                                                                      |
| migrate  | `OWNER_ACCESS_CODE_PREFIX`, `OWNER_ACCESS_CODE_HASH`, `OWNER_DISPLAY_NAME`, `HOME_TENANT_NAME`, `SEED_OWNER_RELEASES`                                                                                                                               |

The same file holds the ESM bundling settings (the `createRequire` banner, `pg-native` external, `node24`
target) used by both `PlatformFunction` and `pnpm --filter @foundry/api check:bundles`, and the two
edge header names.

### Timeouts and Aurora resume

Aurora at 0 ACU pauses after 30 idle minutes and takes about 15–20 s (sometimes more) to resume. No byte
goes out while an API request waits, so the wait must end well before CloudFront or Lambda gives up:

| Number                                    | Value            | Where                                                                                        |
| ----------------------------------------- | ---------------- | -------------------------------------------------------------------------------------------- |
| API database resume budget (per call)     | 40 s             | `lambda-contract.json` → `DB_RESUME_BUDGET_MS`; then 503 `database_resuming` + `Retry-After` |
| CloudFront origin read timeout (`/api/*`) | 60 s             | `API_ORIGIN_READ_TIMEOUT_SECONDS` (the most the default quota allows)                        |
| API Lambda timeout                        | 60 s             | `config.api.timeoutSeconds` (validated ≥ 40 + 15)                                            |
| Headroom after the resume wait            | 15 s             | `API_TIMING_MARGIN_SECONDS` (synth fails if violated)                                        |
| SSE keep-alive comment                    | 15 s             | `lambda-contract.json`; a streamed turn is never idle for 60 s                               |
| Model budget per turn                     | 25 s + 25 s      | primary + fallback inside the Lambda's remaining time (minus 4 s to persist the outcome)     |
| Migrate: resume wait / Lambda timeout     | ≤ 5 min / 10 min | remaining time minus 4 min for migrations, seed and response                                 |

The public `GET /api/v1/health` never queries the database (it reports the deployed `APP_VERSION` and the
state recent requests observed), so uptime checks cannot keep Aurora awake; `GET /api/v1/admin/health`
(platform admin) probes it.

### Reserved concurrency

`config.api.reservedConcurrency` and `config.worker.reservedConcurrency` are optional: `null` or absent means
unreserved (the account pool). Production sets the API to `null`: some new accounts have a total Lambda
concurrency quota of 10, and any reservation then fails the deploy (`PutFunctionConcurrency`). The cost
guardrails do not depend on it: per-principal and global daily AI spend caps in `platform_settings` are
checked before every model call, plus per-principal turn rate limits and the worker's `maxConcurrency: 2`.
Set a number once the account quota allows (it must leave 10 unreserved).

### Models

`config/production.json` → `models` is mapped to the runtime contract by `src/lib/models.ts`:

| `models.luna.enabled`                             | `MODEL_PRIMARY_ID`                                               | `MODEL_FALLBACK_ID`                              | Mantle permission                |
| ------------------------------------------------- | ---------------------------------------------------------------- | ------------------------------------------------ | -------------------------------- |
| `false` (current: AWS gates Luna for the account) | `models.primary` (`us.anthropic.claude-haiku-4-5-20251001-v1:0`) | `models.fallback` (`us.amazon.nova-2-lite-v1:0`) | none                             |
| `true`                                            | `models.luna.modelId` (`openai.gpt-6-luna`)                      | `models.primary` (Claude Haiku 4.5)              | `bedrock-mantle:CreateInference` |

Production's coach is Claude Haiku 4.5 through its US profile with Nova 2 Lite's US profile behind it (ADR-0026, owner
decision 2026-11-30); rolling back is one line, `models.primary` back to `mistral.mistral-large-3-675b-instruct` (ADR-0025)
or `us.amazon.nova-2-lite-v1:0` (ADR-0024). GPT-6 Luna as the coach through
Bedrock Converse is not that flag: it is `models.primary` `us.openai.gpt-6-luna`, one line, prepared and off
(ADR-0024: the account was refused it; `test/models.test.ts` proves its environment and permissions).

`MODEL_EMBEDDINGS_ID` is always `models.embeddings` (`amazon.titan-embed-text-v2:0`). `models.background` (primary,
fallback, purposes: Nova 2 Lite `us.` then `global.` for `classification`, `eval`, `ingestion`, `seed`; embeddings always go to Titan)
becomes `MODEL_BACKGROUND_PRIMARY_ID`, `MODEL_BACKGROUND_FALLBACK_ID` and `MODEL_BACKGROUND_PURPOSES` of every function
(all three empty without it; a `turn` is never a background purpose), and Luna never moves it (ADR-0022, ADR-0024). Flipping
the flag is a config change plus a normal deploy.

`models.understand` (`enabled`, and optionally `modelId` and `think: "low"`) turns the understand call of a turn on
(docs/architecture/understand.md): `CORE_UNDERSTAND`, `MODEL_UNDERSTAND_ID`, `MODEL_UNDERSTAND_THINK`, `MODEL_UNDERSTAND_SUMS_ID` and `MODEL_UNDERSTAND_SUMS_THINK` (`sumsModelId`, `sumsThink`: the SUMS part's own model, absent = the understand call's) go to the API alone, and a model
of its own is granted to the API alone. Unset, no variable is passed and the API's default, off, stands. Production sets it
(ADR-0025): `enabled: true`, `modelId` `us.amazon.nova-2-lite-v1:0` (the reading and its sums; the sums ran on gpt-oss-120b
for one release and were late), so the API gets `CORE_UNDERSTAND=on` and `MODEL_UNDERSTAND_ID`.

Production's coach model is this configuration: an A/B on another Bedrock model runs in the conversation lab first
(`coach_model`, docs/runbooks/conversation-lab.md), never by changing production; the lab role may invoke the A/B
candidates (`ops/lab/models.json` `live.coach`) and the models suite's (`benchmark`), the app's roles only the effective models above.

### Owner-approved persona releases

`config/production.json` → `homeTenant.ownerReleases` (at most 8 keys of `packages/db/src/seed/owner-releases.ts`,
`packages/db/src/seed/story-releases.ts` or `packages/db/src/seed/coach-releases.ts`)
becomes `SEED_OWNER_RELEASES` on the migrate function: the deploy's seed applies each release once to the home tenant,
created and approved by the deploy owner (ADR-0021). Production names `thomas-2026-11-05` (Thomas, approved by the owner
on 2026-11-05), `amara-seam-again-2026-11-08` (the demo founder Amara's new venture, Seam Again, coached by
Thomas; she leaves SoleSignal, nothing is deleted) and `thomas-everywhere-2026-11-24` (active ventures of Ruth's vEIR and
the Foundry Guide are reassigned to Thomas once, their notebooks carried over). An unknown key fails the seed, so the deploy rolls back before any function changes.

### Voice calls and distillation

`config/production.json` → `speech` (voice calls,
[ADR-0010](../../docs/architecture/adr/0010-realtime-webrtc-deferred.md)) and `distillation` (knowledge-pool
growth, [ADR-0018](../../docs/architecture/adr/0018-veir-knowledge-pools.md)). Both sections are optional;
an absent section means off.

| Key                                 | Production | Effect                                                                                                                                                                                           |
| ----------------------------------- | ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `speech.enabled`                    | `true`     | `SPEECH_ENABLED`; when `false` the API role has no Polly or Transcribe permission and neither speech alarm exists                                                                                |
| `speech.engine`                     | `neural`   | `SPEECH_ENGINE` (`neural` or `generative`), the engine the API tries first. Neural: lower latency, USD 16 per million characters; generative USD 30 and a residual hallucination risk (ADR-0010) |
| `speech.dailyAlarmUsd`              | `15`       | threshold of `FoundryAscent-Speech-Characters-Daily`, converted to characters at the costliest engine a listed voice is billed on (generative); keep it equal to the global daily AI cap         |
| `distillation.sweepEnabled`         | `false`    | `DistillSweep` schedule state (`ENABLED`/`DISABLED`); keep it off (see above)                                                                                                                    |
| `distillation.sweepIntervalMinutes` | `15`       | sweep rate (5–60 minutes) if it is ever enabled                                                                                                                                                  |

Changing any of them is a config change plus a normal deploy. The kill switch in the database
(`ai_enabled`, plus `calls_enabled` for calls) is what stops calls and distillation at runtime; these keys
are the infrastructure-level off switches (no permission, no schedule).

### The vEIR's digital twin

`config/production.json` → `media` (the face and the voices,
[docs/runbooks/avatars.md](../../docs/runbooks/avatars.md), [elevenlabs-voice.md](../../docs/runbooks/elevenlabs-voice.md)).
Optional; absent means off. Production ships the HeyGen sandbox stock face (admins) and the ElevenLabs stock voice.

| Key                           | Production               | Effect                                                                                                                                                                                                                                                                |
| ----------------------------- | ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `media.face.provider`         | `none`                   | `MEDIA_FACE_PROVIDER`; `heygen-liveavatar` wires the vendor face and lets the API role read `foundry-ascent/media/heygen` (only that secret)                                                                                                                          |
| `media.face.sandbox`          | `false`                  | `MEDIA_FACE_SANDBOX`: LiveAvatar sandbox sessions (free, about a minute, the sandbox avatar) for the first live test                                                                                                                                                  |
| `media.face.csp`              | `connect: [], media: []` | exact `wss://`/`https://` origins added to the CSP while a face is wired (no wildcard; empty with `none`; both schemes required when wired)                                                                                                                           |
| `media.face.mode`             | absent (`lite`)          | `MEDIA_FACE_MODE`: `lite` lip-syncs our audio; `full` lets a stock avatar say admitted text in its stock voice (requires `stock`, admins only)                                                                                                                        |
| `media.face.stock`            | absent                   | `MEDIA_FACE_AVATAR_ID`, `MEDIA_FACE_VOICE_ID` (empty when absent): `{avatarId, voiceId?}` LiveAvatar UUIDs; FULL only (refused with `lite`)                                                                                                                           |
| `media.face.audience`         | absent (`everyone`)      | `MEDIA_FACE_AUDIENCE`: `admins` or `everyone`; default `admins` with `full`, which accepts nothing else                                                                                                                                                               |
| `media.voice.provider`        | `elevenlabs-stock`       | `MEDIA_VOICE_PROVIDER`; `elevenlabs` wires the cloned voices, `elevenlabs-stock` also the stock "AI voice" every call speaks with (needs `speech.enabled`: Polly is its fallback); either lets the API role read `foundry-ascent/media/elevenlabs` (only that secret) |
| `media.voice.voiceId`         | `AaOhDHYJ1XLZk74lXhdE`   | `MEDIA_VOICE_ID`: the ElevenLabs stock voice (`elevenlabs-stock` only, where it is required; [why this one](../../docs/runbooks/elevenlabs-voice.md#3-the-voice-and-how-to-change-it))                                                                                |
| `media.voice.model`           | `eleven_flash_v2_5`      | `MEDIA_VOICE_MODEL`                                                                                                                                                                                                                                                   |
| `media.voice.fallback`        | `polly`                  | who says a unit ElevenLabs fails on (Amazon Polly, the only value)                                                                                                                                                                                                    |
| `media.voice.fallbackVoiceId` | `Matthew`                | `MEDIA_VOICE_FALLBACK_VOICE_ID`: the Polly voice that says it, a voice of `packages/core/speech-voices.json` of the stock voice's gender (`elevenlabs-stock` only, where it is required), whatever the call's own Polly voice                                         |
| `media.voice.zeroRetention`   | `false`                  | `MEDIA_VOICE_ZERO_RETENTION`: asks ElevenLabs to keep nothing (Enterprise accounts only)                                                                                                                                                                              |

The secret names come from `packages/core/media-vendors.json` (`src/lib/media-vendors.ts`), the file the API
reads them from. Wiring a vendor is a config change plus a normal deploy; using it still needs Admin › Settings
(`faces_enabled`, `cloned_voice_enabled`, both off) and the persona's consent and media in the studio.

## Prerequisites

1. **Bootstrap** (once, account administrator in AWS CloudShell): `infra/iam/apply-bootstrap-access.sh`
   publishes `FoundryAscent-Boundary`, then `infra/iam/cdk-bootstrap.sh` bootstraps `CDKToolkit` in
   `us-east-1` with the boundary on the CloudFormation execution role and the AWS-managed S3 key. Without
   the boundary policy every role creation is denied. The CI identity cannot bootstrap
   ([`infra/iam/README.md`](../iam/README.md)).
2. Node ≥ 22 (Lambdas run Node 24), pnpm 10, dependencies installed at the repository root. No Docker:
   bundling runs the workspace's esbuild locally.
3. Build inputs for a deployable synth: `apps/api/src/handlers/{api,worker,migrate}.ts` and
   `pnpm --filter @foundry/web build` (`apps/web/dist/index.html`). Missing inputs fail the synth.

## Commands

```bash
pnpm --filter @foundry/infra typecheck
pnpm --filter @foundry/infra test                 # synth + assertions + cdk-nag + snapshots
pnpm --filter @foundry/infra test -u           # accept reviewed template snapshot changes
pnpm --filter @foundry/infra synth:stub           # synth without built assets (FA_SYNTH_STUB_ASSETS=1)

# Deployable synth / diff / deploy (credentials for the target account; CI uses the OIDC role)
pnpm --filter @foundry/infra exec cdk synth --quiet -c appVersion=$(git rev-parse --short HEAD)
pnpm --filter @foundry/infra exec cdk diff --all -c appVersion=$(git rev-parse --short HEAD)
pnpm --filter @foundry/infra exec cdk deploy --all --require-approval never -c appVersion=$(git rev-parse --short HEAD)
```

Context keys: `appVersion` (default `dev`; CI passes the commit SHA), `siteDomainName` +
`siteCertificateArn` (optional custom domain, ACM certificate in `us-east-1`), `githubOidcProviderArn`
(import an existing provider; `deploy.yml` resolves and passes it automatically, see Foundation above).

`FA_SYNTH_STUB_ASSETS=1` swaps the handlers and SPA for stubs under `node_modules/.cache`. A stub assembly
is **not deployable**: every stub handler throws, so the migrate custom resource fails and CloudFormation
rolls the App stack back before stub code serves traffic.

First deploy order (handled by `--all`): Foundation → Data (~10 min, Aurora) → App (~10 min, CloudFront).
The deploy workflow then assumes the `GitHubDeployRoleArn` output through GitHub OIDC
([ADR-0016](../../docs/architecture/adr/0016-staged-iam-github-oidc.md)).

## Design notes

- **No stack cycles.** The CloudFront domain is generated, so nothing created before the distribution
  can reference it:
  - _Upload CORS._ The documents bucket (Data stack, deployed first) allows `PUT` (uploads) and `GET` (the
    document viewer reads a file it was given a presigned URL for) from `https://*.cloudfront.net` (plus the
    custom domain when configured), headers `content-type`, `content-md5`, `x-amz-*`. A presigned URL (one
    key, short-lived, signed by the API role) is the authorization; CORS only decides which pages may use
    one from a browser. The API role may sign GETs of venture documents only (`GET /documents/:id/file`,
    after the venture check); every other object (vEIR libraries, anything stored under `tenants/` later)
    stays denied to it.
  - _Recordings CORS._ The call recordings bucket (Data stack, ADR-0023) allows `PUT` and `GET` (headers
    `content-type`, `range`) only from the exact origins in `config/production.json` `recordings.corsOrigins`
    (the distribution's own `https://` origin, known since the first deploy; a new environment deploys once,
    then names it) plus the custom domain when configured. No wildcard.
  - _`SITE_ORIGIN`._ Distribution → Function URL → API function, so the function's environment cannot
    contain the distribution domain. Without a custom domain `SITE_ORIGIN` is not set; the `/api/*`
    viewer-request function sets `x-fa-viewer-host` to the Host the browser addressed (CloudFront only
    routes Hosts that belong to the distribution, the client value is overwritten, and the Function URL
    only accepts SigV4 requests from this distribution), so the API uses `https://<x-fa-viewer-host>`.
    With `siteDomainName` the origin is static and passed as `SITE_ORIGIN`.
- **Cross-stack references are weak** (`@aws-cdk/core:defaultCrossStackReferences: "weak"`, the 2.272
  recommendation): the App stack reads Data outputs with `Fn::GetStackOutput`, so changing an output never
  deadlocks on an export. Termination protection on Data replaces the coupling strong references gave.
- **Access policies live with the data.** The Data stack owns the IAM policies for its cluster, secret and
  bucket; the App stack only decides which role gets which.
- **TLS 1.2 minimum needs a custom domain.** With the default `*.cloudfront.net` certificate CloudFront fixes
  the viewer security policy at TLSv1; `siteDomainName` + `siteCertificateArn` switch to `TLSv1.2_2021`.
  HSTS is sent either way.
- **Retention.** The cluster snapshots on delete; the secret and buckets use `RetainExceptOnCreate`
  (kept on delete/replace, but not orphaned by a failed first deploy). Because of deletion protection,
  a failed _first_ Data deploy that already created the cluster ends in `ROLLBACK_FAILED`: disable
  deletion protection on `foundry-ascent` and continue the rollback.

### Permissions-boundary conflicts avoided

| Boundary denies                                                        | How the app stays clear                                                                                                                      |
| ---------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `ec2:CreateNatGateway`, `ec2:AllocateAddress`, `ec2:CreateVpcEndpoint` | Isolated subnets only; Lambdas run outside the VPC and use the Data API                                                                      |
| `ec2:RunInstances`                                                     | No instances (asserted in tests)                                                                                                             |
| `kms:CreateKey`                                                        | AWS-managed keys only (RDS, Secrets Manager, S3 SSE-S3, SQS SSE-SQS); unencrypted SNS (alarm metadata only, CloudWatch cannot use `aws/sns`) |
| `rds:CreateDBInstance` unless `db.serverless`                          | Single `db.serverless` writer                                                                                                                |
| `rds:CreateDBProxy`                                                    | Data API instead of a proxy                                                                                                                  |
| `lambda:PutProvisionedConcurrencyConfig`                               | No provisioned concurrency (reserved concurrency optional, off by default)                                                                   |
| `wafv2:CreateWebACL`                                                   | No WAF (cdk-nag CFR2 acknowledged); abuse controls live in the API                                                                           |
| Roles without the boundary                                             | Boundary injected into every role, CDK-internal ones included (asserted in tests)                                                            |

### cdk-nag

`AwsSolutionsChecks` (cdk-nag 3, CDK policy-validation plugin) runs on every synth; any unacknowledged finding
fails synthesis. cdk-nag 3 replaced `NagSuppressions` with `Validations.of(construct).acknowledge()`; all
acknowledgments go through `src/lib/nag.ts`, which requires a rule-specific id and a written reason and
derives IAM5 finding ids from the policy values themselves. They are attached to the narrowest construct:

| Finding                | Where                                                              | Why                                                                                                                                                         |
| ---------------------- | ------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| IAM5                   | GitHub deploy policy                                               | bootstrap role prefix, stack-id suffix, `ListStacks`/`ce` without resource scoping, platform log groups                                                     |
| IAM5                   | api/worker/migrate roles, documents policy                         | foundation models in all regions (cross-region/global profiles), Mantle on `*` (Luna only), `tenants/*` objects                                             |
| IAM5                   | api role                                                           | Polly (no resource-level permissions without a lexicon) and Transcribe streaming (no resource types) on `*`, pinned to `us-east-1` by `aws:RequestedRegion` |
| IAM4, IAM5, L1         | BucketDeployment handler, provider framework (aws-cdk-lib managed) | generated by the construct library                                                                                                                          |
| RDS6                   | Aurora                                                             | Data API only, no network path for IAM DB auth                                                                                                              |
| SMG4                   | Aurora secret                                                      | rotation Lambda needs VPC endpoint/NAT (denied)                                                                                                             |
| S1                     | site bucket                                                        | public build output, read only via OAC                                                                                                                      |
| CFR1, CFR2, CFR3, CFR4 | distribution                                                       | no geo policy, WAF denied, logging v1 needs ACLs, default certificate (CFR4 only without custom domain)                                                     |

## Cost notes (idle ≈ $1–3/month plus usage)

- Aurora: $0 compute while paused (after 30 idle minutes), about $0.06 an hour while awake at 0.5 ACU; the
  first request after a pause waits about 15–20 s. `aurora.minCapacityAcu: 0.5` would keep it awake for
  about $44 a month with no wait (docs/runbooks/cost-controls.md, "Aurora: paused when idle").
  Storage ~$0.10/GB-month. Max 2 ACU caps the bill under load. Backups within the retention window of the
  cluster size are free.
- No NAT gateway, EIP, VPC endpoint, customer KMS key, WAF, provisioned concurrency or Performance Insights.
- Secrets Manager: one secret ($0.40/month). S3/CloudFront/SQS/SNS/CloudWatch alarms: cents at V1 traffic
  (7 standard alarms ≈ $0.70/month). Log groups expire after 30 days; access logs after 90.
- EventBridge Scheduler: the daily schedule sends 30 messages a month (free tier); the disabled sweep
  sends none. A sweep querying Aurora every 15 minutes would keep it awake all the time (it pauses only
  after 30 idle minutes; ADR-0018 "Cost").
- Amazon Polly (voice calls): per character synthesized (neural USD 16, generative USD 30 per million;
  a 70-word spoken reply is about 420 characters, ≈ USD 0.007 neural). Metered in `usage_ledger` (purpose
  `speech`) under the global daily cap, not a person's own AI cap; the two speech alarms are the backstop.
- Amazon Transcribe streaming (voice calls): billed while the browser's stream is open, silence included.
  AWS lists about USD 0.01 per minute; the app meters the microphone time each heartbeat reports at USD
  0.024 per minute (purpose `speech`, under the global daily cap), which errs high; the owner confirms the
  real rate in Billing. Streams a modified client opens beyond what it reports are out of the API's reach,
  so AWS's 25-concurrent-stream quota and the AWS Budget are the backstops
  ([cost controls](../../docs/runbooks/cost-controls.md#where-the-money-goes)).
- Reserved concurrency is off by default (see [Reserved concurrency](#reserved-concurrency)); the daily
  AI spend caps are the cost guardrail.
- Bedrock spend is capped per day in the database (`platform_settings`), outside this stack.
- Public `/health` polling costs nothing on the database side (no query).
