/**
 * FoundryAscent-App: Lambdas (api, worker, migrate), the SPA bucket, CloudFront and alarms.
 *
 *   CloudFront ──/*──────► S3 site bucket (OAC; SPA rewrite function; long-cache hashed assets)
 *              └─/api/*──► Lambda Function URL (OAC + AWS_IAM, RESPONSE_STREAM, uncached)
 *
 * Deploy ordering: the migrate custom resource runs first; the api and worker functions and the site
 * deployments depend on it, so new application code only goes live after its migrations have been
 * applied, and a failed migration rolls the stack back before any function or page changes.
 */
import { Aws, CfnOutput, CustomResource, Duration, RemovalPolicy, Stack, type StackProps } from 'aws-cdk-lib';
import * as acm from 'aws-cdk-lib/aws-certificatemanager';
import * as cloudfront from 'aws-cdk-lib/aws-cloudfront';
import * as origins from 'aws-cdk-lib/aws-cloudfront-origins';
import * as cloudwatch from 'aws-cdk-lib/aws-cloudwatch';
import * as cwActions from 'aws-cdk-lib/aws-cloudwatch-actions';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import { SqsEventSource } from 'aws-cdk-lib/aws-lambda-event-sources';
import * as logs from 'aws-cdk-lib/aws-logs';
import type * as rds from 'aws-cdk-lib/aws-rds';
import * as s3 from 'aws-cdk-lib/aws-s3';
import * as s3deploy from 'aws-cdk-lib/aws-s3-deployment';
import * as scheduler from 'aws-cdk-lib/aws-scheduler';
import * as schedulerTargets from 'aws-cdk-lib/aws-scheduler-targets';
import type * as secretsmanager from 'aws-cdk-lib/aws-secretsmanager';
import * as sns from 'aws-cdk-lib/aws-sns';
import type * as sqs from 'aws-cdk-lib/aws-sqs';
import * as cr from 'aws-cdk-lib/custom-resources';
import type { Construct } from 'constructs';
import type { PlatformConfig } from '../config.js';
import {
  API_VIEWER_REQUEST_CODE,
  createSecurityHeadersPolicy,
  documentsUploadOrigin,
  createViewerRequestFunction,
  SPA_REWRITE_CODE,
  speechToTextOrigin,
} from '../constructs/edge.js';
import { PlatformFunction } from '../constructs/platform-function.js';
import {
  API_DB_RESUME_BUDGET_SECONDS,
  API_ORIGIN_READ_TIMEOUT_SECONDS,
  API_SSE_KEEP_ALIVE_SECONDS,
  API_TIMING_MARGIN_SECONDS,
  DOCUMENTS_PREFIX,
  RECORDINGS_PREFIX,
  ENVIRONMENT_NAME,
  INSIGHTS_TIMEOUT_MINUTES,
  JOBS_MAX_RECEIVE_COUNT,
  MIGRATE_TIMEOUT_MINUTES,
  NAMES,
  SPEECH_ALARM_CHARACTERS_PER_HOUR,
  speechAlarmCharactersPerDay,
  speechUsdAtMost,
  WORKER_TIMEOUT_SECONDS,
} from '../lib/constants.js';
import { environmentNames, LAMBDA_CONTRACT, type LambdaRole } from '../lib/lambda-contract.js';
import { loadMediaVendorSecrets, secretArnPattern } from '../lib/media-vendors.js';
import { migrationsChecksum } from '../lib/migrations.js';
import { retentionDays } from '../lib/logs.js';
import { SPEECH_VOICES } from '../lib/speech-voices.js';
import {
  type BedrockRuntimeAccess,
  effectiveModels,
  understandEnvironment,
  embeddingsAccess,
  reasoningAccess,
  usesMantle,
  usesOpenAiProfile,
  withoutUnderstand,
} from '../lib/models.js';
import {
  acknowledge,
  managedPolicy,
  type NagAcknowledgment,
  wildcardAction,
  wildcardResource,
} from '../lib/nag.js';
import type { AppAssets } from '../paths.js';

/** Optional custom domain (alternate domain name + ACM certificate in us-east-1). */
export interface SiteDomain {
  readonly domainName: string;
  readonly certificateArn: string;
}

export interface AppStackProps extends StackProps {
  readonly config: PlatformConfig;
  /** Release identifier (git SHA in CI); passed to the API and forces the migrate resource to re-run. */
  readonly appVersion: string;
  readonly assets: AppAssets;
  readonly cluster: rds.IDatabaseCluster;
  readonly clusterSecret: secretsmanager.ISecret;
  readonly documentsBucket: s3.IBucket;
  /** Founders' call recordings (Data stack; ADR-0023). */
  readonly recordingsBucket: s3.IBucket;
  /** rds-data:* on the cluster + secretsmanager:GetSecretValue on its secret (Data stack). */
  readonly databaseAccessPolicy: iam.IManagedPolicy;
  /** Read/write on `tenants/*` of the documents bucket (Data stack). */
  readonly documentsAccessPolicy: iam.IManagedPolicy;
  /** Sign uploads and replays of call recordings, check sizes, delete (Data stack). */
  readonly recordingsAccessPolicy: iam.IManagedPolicy;
  readonly jobsQueue: sqs.IQueue;
  readonly jobsDeadLetterQueue: sqs.IQueue;
  readonly siteDomain?: SiteDomain;
}

/** Cache-Control for content-hashed build output under /assets/. */
const IMMUTABLE_CACHE = 'public, max-age=31536000, immutable';
/** Cache-Control for everything else (index.html, favicon, ...): always revalidate. */
const REVALIDATE_CACHE = 'public, max-age=0, must-revalidate';

export class AppStack extends Stack {
  readonly api: PlatformFunction;
  readonly worker: PlatformFunction;
  readonly migrate: PlatformFunction;
  /** Operator insights (read-only), invoked only by the ops-insights role (Foundation stack). */
  readonly insights: PlatformFunction;
  readonly functionUrl: lambda.FunctionUrl;
  readonly distribution: cloudfront.Distribution;
  readonly siteBucket: s3.Bucket;
  readonly alarmTopic: sns.Topic;
  /** Daily maintenance schedule (EventBridge Scheduler -> jobs queue -> worker). */
  readonly dailyMaintenance: scheduler.Schedule;
  /** Optional distillation sweep (EventBridge Scheduler -> jobs queue -> worker), disabled by default. */
  readonly distillSweep: scheduler.Schedule;

  constructor(scope: Construct, id: string, props: AppStackProps) {
    super(scope, id, props);
    const { config, assets } = props;
    const logRetention = retentionDays(config.logRetentionDays);
    const siteOrigin = props.siteDomain ? `https://${props.siteDomain.domainName}` : undefined;
    const models = effectiveModels(config.models);

    // ---- Timing invariants (README "Timeouts and Aurora resume") ------------------------------------------
    // An API request waits at most API_DB_RESUME_BUDGET_SECONDS for Aurora to resume, then answers 503
    // database_resuming + Retry-After. That must fit, with headroom, inside both the CloudFront origin read
    // timeout (no byte is sent while waiting) and the Lambda timeout; a streamed turn stays alive through
    // keep-alive comments well inside the read timeout.
    assertTiming(config.api.timeoutSeconds);

    // ---- Runtime contract environment (apps/api/lambda-contract.json) ----------------------------------
    // Each function gets exactly the variables of its role: the owner's access-code hash only reaches the
    // migrate function, the queue URL only the API, and so on.
    const values: Record<string, string> = {
      APP_ENV: ENVIRONMENT_NAME,
      APP_VERSION: props.appVersion,
      LOG_LEVEL: 'info',
      DB_DRIVER: 'dataapi',
      DB_CLUSTER_ARN: props.cluster.clusterArn,
      DB_SECRET_ARN: props.clusterSecret.secretArn,
      DB_NAME: NAMES.databaseName,
      DB_RESUME_BUDGET_MS: String(API_DB_RESUME_BUDGET_SECONDS * 1000),
      DOCUMENTS_BUCKET: props.documentsBucket.bucketName,
      RECORDINGS_BUCKET: props.recordingsBucket.bucketName,
      JOBS_QUEUE_URL: props.jobsQueue.queueUrl,
      JOBS_MAX_RECEIVE_COUNT: String(JOBS_MAX_RECEIVE_COUNT),
      MODEL_PROVIDER: 'bedrock',
      MODEL_PRIMARY_ID: models.primary,
      MODEL_FALLBACK_ID: models.fallback,
      MODEL_EMBEDDINGS_ID: models.embeddings,
      // The background purposes' own models: all three, or all three empty (the gateway reads empty as unset).
      MODEL_BACKGROUND_PRIMARY_ID: models.background?.primary ?? '',
      MODEL_BACKGROUND_FALLBACK_ID: models.background?.fallback ?? '',
      MODEL_BACKGROUND_PURPOSES: models.background?.purposes.join(',') ?? '',
      BEDROCK_REGION: config.region,
      OWNER_ACCESS_CODE_PREFIX: config.owner.accessCodePrefix,
      OWNER_ACCESS_CODE_HASH: config.owner.accessCodeHash,
      OWNER_DISPLAY_NAME: config.owner.displayName,
      HOME_TENANT_SLUG: config.homeTenant.slug,
      HOME_TENANT_NAME: config.homeTenant.name,
      SEED_OWNER_RELEASES: config.homeTenant.ownerReleases.join(','),
      SPEECH_ENABLED: String(config.speech.enabled),
      SPEECH_ENGINE: config.speech.engine,
      MEDIA_FACE_PROVIDER: config.media.face.provider,
      MEDIA_FACE_SANDBOX: String(config.media.face.sandbox),
      ...mediaFaceEnvironment(config.media.face),
      MEDIA_VOICE_PROVIDER: config.media.voice.provider,
      MEDIA_VOICE_MODEL: config.media.voice.model,
      MEDIA_VOICE_ZERO_RETENTION: String(config.media.voice.zeroRetention),
      MEDIA_VOICE_ID: config.media.voice.voiceId ?? '',
      MEDIA_VOICE_FALLBACK_VOICE_ID: config.media.voice.fallbackVoiceId ?? '',
    };
    // A value no function receives is a variable dropped on the way: refused unless the API assumes that same value
    // when the variable is absent (the face's LITE defaults, until the contract lists MEDIA_FACE_*).
    assertEveryValueDelivered(values, new Set(LAMBDA_ROLES.flatMap((role) => environmentNames(role))));
    const environmentFor = (role: LambdaRole): Record<string, string> =>
      Object.fromEntries(
        environmentNames(role).map((name) => {
          const value = values[name];
          if (value === undefined)
            throw new Error(`No value for runtime-contract variable ${name} (${role})`);
          return [name, value];
        }),
      );
    // SITE_ORIGIN is only known up front with a custom domain. Otherwise the distribution domain is
    // generated by CloudFront and referencing it here would create a cycle (distribution -> Function URL
    // -> function -> distribution); the API then derives its origin from VIEWER_HOST_HEADER.
    const apiEnvironment = {
      ...environmentFor('api'),
      ...(siteOrigin ? { SITE_ORIGIN: siteOrigin } : {}),
      ...understandEnvironment(config.models),
    };

    const functionDefaults = {
      depsLockFilePath: assets.depsLockFilePath,
      projectRoot: assets.projectRoot,
      logRetention,
    };

    // ---- Functions ---------------------------------------------------------------------------------------
    this.migrate = new PlatformFunction(this, 'Migrate', {
      ...functionDefaults,
      functionName: NAMES.migrateFunction,
      description: 'CloudFormation custom resource: database migrations, synthetic seed, seed embeddings',
      entry: assets.handlers.migrate,
      memorySize: 1024,
      timeout: Duration.minutes(MIGRATE_TIMEOUT_MINUTES),
      environment: environmentFor('migrate'),
    });

    this.api = new PlatformFunction(this, 'Api', {
      ...functionDefaults,
      functionName: NAMES.apiFunction,
      description: 'Foundry Ascent HTTP API (Hono, response streaming) behind CloudFront',
      entry: assets.handlers.api,
      memorySize: config.api.memoryMb,
      timeout: Duration.seconds(config.api.timeoutSeconds),
      // null: no reservation (accounts with a total quota of 10 cannot reserve any); spend caps guard cost.
      reservedConcurrentExecutions: config.api.reservedConcurrency,
      environment: apiEnvironment,
    });

    this.worker = new PlatformFunction(this, 'Worker', {
      ...functionDefaults,
      functionName: NAMES.workerFunction,
      description: 'Foundry Ascent jobs worker (ingestion, embeddings, distillation, daily maintenance)',
      entry: assets.handlers.worker,
      memorySize: 1024,
      timeout: Duration.seconds(WORKER_TIMEOUT_SECONDS),
      reservedConcurrentExecutions: config.worker.reservedConcurrency,
      environment: environmentFor('worker'),
    });

    // Read-only operator insights (apps/api/src/jobs/insights.ts): database access only (every read runs in a
    // read-only transaction); no models, documents or queue. Its only invoker is the ops-insights role.
    this.insights = new PlatformFunction(this, 'Insights', {
      ...functionDefaults,
      functionName: NAMES.insightsFunction,
      description: 'Foundry Ascent operator insights (read-only metadata and the sealed transcript export)',
      entry: assets.handlers.insights,
      memorySize: 1024,
      timeout: Duration.minutes(INSIGHTS_TIMEOUT_MINUTES),
      environment: environmentFor('insights'),
    });
    this.insights.role.addManagedPolicy(props.databaseAccessPolicy);

    // ---- Permissions -------------------------------------------------------------------------------------
    // Database and document access are managed policies owned by the Data stack (next to the resources
    // they cover); this stack decides which function gets which.
    for (const fn of [this.api, this.worker]) {
      fn.role.addManagedPolicy(props.databaseAccessPolicy);
      fn.role.addManagedPolicy(props.documentsAccessPolicy);
    }
    this.migrate.role.addManagedPolicy(props.databaseAccessPolicy);
    props.jobsQueue.grantSendMessages(this.api.role);

    // Call recordings (ADR-0023). The API signs a recording's presigned uploads and replays, checks the sizes that
    // arrived and deletes it; the worker's daily maintenance only deletes the files of deleted recordings: it never
    // signs an upload or a replay.
    this.api.role.addManagedPolicy(props.recordingsAccessPolicy);
    this.worker.role.addManagedPolicy(props.recordingsAccessPolicy);
    this.worker.role.addToPolicy(
      new iam.PolicyStatement({
        sid: 'RecordingsWorkerDeletesOnly',
        effect: iam.Effect.DENY,
        actions: ['s3:PutObject', 's3:GetObject'],
        resources: [`arn:${Aws.PARTITION}:s3:::${props.recordingsBucket.bucketName}/*`],
      }),
    );

    // Documents, per role. The deployed Data stack's DocumentsAccessPolicy grants Get/Put/Delete on
    // tenants/*; an explicit deny narrows each role to what it uses without touching that stack:
    //   api    PutObject (signs presigned uploads) + DeleteObject (document delete) + GetObject on venture
    //          documents only (tenants/*/ventures/*/documents/*), to sign the document viewer's presigned
    //          GETs (the function itself never reads a file; it signs a short GET of one key after checking
    //          the reader may see it). An allow-list: every other object, a vEIR's library or anything
    //          stored under tenants/ later, stays unreadable without a change here.
    //   worker GetObject (ingestion); never writes or deletes.
    //          The same allow-list keeps the call recordings' keys signable (ADR-0023): the api signs a recording's
    //          replay and checks the size of an upload (HeadObject) after checking the recording is the caller's own.
    const documentObjects = `arn:${Aws.PARTITION}:s3:::${props.documentsBucket.bucketName}/${DOCUMENTS_PREFIX}*`;
    const ventureDocuments = `arn:${Aws.PARTITION}:s3:::${props.documentsBucket.bucketName}/${DOCUMENTS_PREFIX}*/ventures/*/documents/*`;
    const callRecordings = `arn:${Aws.PARTITION}:s3:::${props.recordingsBucket.bucketName}/${RECORDINGS_PREFIX}*/recordings/*`;
    this.api.role.addToPolicy(
      new iam.PolicyStatement({
        sid: 'DocumentsApiReadsOnlyVentureDocuments',
        effect: iam.Effect.DENY,
        actions: ['s3:GetObject'],
        notResources: [ventureDocuments, callRecordings],
      }),
    );
    this.worker.role.addToPolicy(
      new iam.PolicyStatement({
        sid: 'DocumentsWorkerReadOnly',
        effect: iam.Effect.DENY,
        actions: ['s3:PutObject', 's3:DeleteObject'],
        resources: [documentObjects],
      }),
    );

    // Bedrock: only the effective models (lib/models.ts). Converse/ConverseStream authorize through
    // InvokeModel/InvokeModelWithResponseStream. Profiles are granted in the invoking region; the foundation model
    // behind them where the profile routes: the destination regions of a geography profile whose model card was
    // checked (Nova 2 Lite's `us.` profile: us-east-1, us-east-2, us-west-2), every region otherwise, plus the
    // region-less ARN that `global.` profiles are authorized against. A bare id served in the region with no profile
    // (Mistral Large 3, gpt-oss-120b: lib/models.ts `servedInRegionOnly`) is granted in the platform region alone.
    const foundationModelArn = (modelId: string, region = '*'): string =>
      `arn:${Aws.PARTITION}:bedrock:${region}::foundation-model/${modelId}`;
    const regionlessFoundationModelArn = (modelId: string): string =>
      `arn:${Aws.PARTITION}:bedrock:::foundation-model/${modelId}`;
    const profileArn = (profileId: string): string =>
      `arn:${Aws.PARTITION}:bedrock:${config.region}:${Aws.ACCOUNT_ID}:inference-profile/${profileId}`;
    const runtimeResources = (access: BedrockRuntimeAccess): string[] => [
      ...access.foundationModels.map((id) => foundationModelArn(id)),
      ...access.regionalFoundationModels.flatMap(({ modelId, regions }) =>
        regions.map((region) => foundationModelArn(modelId, region)),
      ),
      ...access.globalFoundationModels.map(regionlessFoundationModelArn),
      ...access.inferenceProfiles.map(profileArn),
      // An OpenAI model behind a profile also needs the account's default project (lib/models.ts).
      ...(usesOpenAiProfile(access.inferenceProfiles)
        ? [`arn:${Aws.PARTITION}:bedrock:${config.region}:${Aws.ACCOUNT_ID}:project/default`]
        : []),
    ];
    // The understand call's models go to the API alone: only it runs turns with the call on and is given its
    // variables (understandEnvironment); the worker's are the same models without them.
    const modelsOf = (fn: PlatformFunction) => (fn === this.api ? models : withoutUnderstand(models));
    const reasoningResourcesOf = (fn: PlatformFunction): string[] => [
      ...runtimeResources(reasoningAccess(modelsOf(fn), config.region)),
      ...runtimeResources(embeddingsAccess(models, config.region)),
    ];
    const embeddingResources = runtimeResources(embeddingsAccess(models, config.region));

    for (const fn of [this.api, this.worker]) {
      fn.role.addToPolicy(
        new iam.PolicyStatement({
          sid: 'BedrockRuntimeModels',
          actions: ['bedrock:InvokeModel', 'bedrock:InvokeModelWithResponseStream'],
          resources: reasoningResourcesOf(fn),
        }),
      );
      if (usesMantle(modelsOf(fn))) {
        fn.role.addToPolicy(
          new iam.PolicyStatement({
            sid: 'BedrockMantleInference',
            actions: ['bedrock-mantle:CreateInference'],
            resources: ['*'],
          }),
        );
      }
    }
    // Seeding computes embeddings only.
    this.migrate.role.addToPolicy(
      new iam.PolicyStatement({
        sid: 'BedrockEmbeddings',
        actions: ['bedrock:InvokeModel'],
        resources: embeddingResources,
      }),
    );

    // Speech (voice calls, ADR-0010), API role only, pinned to the platform region:
    //   Polly       turns validated vEIR text into audio. Neither action supports resource-level
    //               permissions unless a lexicon is used (none is). DescribeVoices lets the API check a
    //               persona's voice id against the configured engine.
    //   Transcribe  the API presigns a short-lived StartStreamTranscriptionWebSocket URL with its own
    //               credentials; the browser opens it and streams audio to AWS directly, so the
    //               founder's audio never reaches this platform. The action has no resource types and no
    //               action condition keys (Service Authorization Reference, checked 2026-10-16).
    // Neither service has provisioned or long-running resources to deny.
    if (config.speech.enabled) {
      const inPlatformRegion = { StringEquals: { 'aws:RequestedRegion': config.region } };
      this.api.role.addToPolicy(
        new iam.PolicyStatement({
          sid: 'PollySpeech',
          actions: ['polly:SynthesizeSpeech', 'polly:DescribeVoices'],
          resources: ['*'],
          conditions: inPlatformRegion,
        }),
      );
      this.api.role.addToPolicy(
        new iam.PolicyStatement({
          sid: 'TranscribeStreaming',
          actions: ['transcribe:StartStreamTranscriptionWebSocket'],
          resources: ['*'],
          conditions: inPlatformRegion,
        }),
      );
    }

    // The vEIR's digital twin (docs/runbooks/avatars.md), API role only: read exactly the API key of each vendor the
    // deployment wires (packages/core/media-vendors.json), nothing while none is. The secrets use the AWS managed
    // key, so no KMS grant is needed; `-??????` is Secrets Manager's suffix of that one secret.
    const mediaSecrets = loadMediaVendorSecrets();
    const mediaSecretArns = [
      ...(config.media.face.provider === 'heygen-liveavatar' ? [mediaSecrets.face] : []),
      // The clones (`elevenlabs`) and the stock voice (`elevenlabs-stock`) use the same ElevenLabs key.
      ...(config.media.voice.provider === 'polly' ? [] : [mediaSecrets.voice]),
    ].map((name) => secretArnPattern(Aws.PARTITION, config.region, Aws.ACCOUNT_ID, name));
    if (mediaSecretArns.length > 0) {
      this.api.role.addToPolicy(
        new iam.PolicyStatement({
          sid: 'MediaVendorKeys',
          actions: ['secretsmanager:GetSecretValue'],
          resources: mediaSecretArns,
        }),
      );
    }

    const foundationModelAcks = (resourceArns: readonly string[]): NagAcknowledgment[] =>
      resourceArns
        .filter((arn) => arn.includes(':bedrock:*::foundation-model/'))
        .map((arn) => ({
          id: wildcardResource(this, arn),
          reason:
            'Foundation-model ARNs carry no account; the region is a wildcard because cross-region (us.) and global inference profiles route to other regions. The model id itself is pinned.',
        }));
    // One finding id (Resource::*) per role, so the reasons for every statement on * are joined.
    const wildcardReasons = (fn: PlatformFunction): string[] => [
      ...(usesMantle(modelsOf(fn))
        ? [
            'bedrock-mantle:CreateInference (GPT-6 Luna on the OpenAI-compatible Mantle endpoint) does not support resource-level permissions; it is the only Bedrock action granted on *.',
          ]
        : []),
      ...(fn === this.api && config.speech.enabled
        ? [
            'polly:SynthesizeSpeech and polly:DescribeVoices have no resource-level permissions without a lexicon (none is used); the statement is limited to the platform region by aws:RequestedRegion.',
            'transcribe:StartStreamTranscriptionWebSocket has no resource types in the Service Authorization Reference; the API only presigns short-lived browser URLs with it, limited to the platform region by aws:RequestedRegion.',
          ]
        : []),
    ];
    for (const fn of [this.api, this.worker]) {
      acknowledge(fn.role, ...foundationModelAcks(reasoningResourcesOf(fn)));
      const reasons = wildcardReasons(fn);
      if (reasons.length > 0)
        acknowledge(fn.role, { id: wildcardResource(this, '*'), reason: reasons.join(' ') });
    }
    acknowledge(this.migrate.role, ...foundationModelAcks(embeddingResources));

    // ---- Worker: SQS event source --------------------------------------------------------------------------
    this.worker.function.addEventSource(
      new SqsEventSource(props.jobsQueue, {
        batchSize: 5,
        reportBatchItemFailures: true,
        // Caps concurrent pollers so ingestion bursts cannot exhaust Aurora (2 ACU) or the AI budget.
        maxConcurrency: 2,
      }),
    );

    // ---- Daily maintenance -----------------------------------------------------------------------------------
    // Once a day the worker ends ephemeral sessions idle for 24 h and redacts the turns of ended ephemeral
    // sessions (apps/api/src/jobs/worker.ts, maintenance job). EventBridge Scheduler rather than an
    // EventBridge rule: a rule's SQS target needs a statement in the queue's resource policy, which lives in
    // the Data stack; the schedule instead uses its own role in this stack, granted sqs:SendMessage on the
    // queue only. Free tier: 30 invocations a month.
    this.dailyMaintenance = new scheduler.Schedule(this, 'DailyMaintenance', {
      description: 'Foundry Ascent daily maintenance (ephemeral session expiry and redaction)',
      schedule: scheduler.ScheduleExpression.rate(Duration.days(1)),
      target: new schedulerTargets.SqsSendMessage(props.jobsQueue, {
        input: scheduler.ScheduleTargetInput.fromText(LAMBDA_CONTRACT.worker.dailyMaintenanceMessage),
        retryAttempts: 5,
        maxEventAge: Duration.hours(1),
      }),
    });

    // ---- Distillation sweep (ADR-0018), disabled -----------------------------------------------------------
    // Distillation (digest, notebook delta, memory and lesson candidates) runs from jobs the API enqueues:
    // a distill_session message delayed 9 minutes after each turn, which arrives while Aurora is still up
    // from that turn (it pauses after 30 idle minutes); one at session end; and the bounded daily
    // maintenance backstop. Nothing runs while nobody talks. The polling sweep below, which that replaced,
    // ships disabled (`distillation.sweepEnabled: false`): a sweep that queries every 15 minutes would keep
    // the cluster awake all the time (about USD 44 a month at 0.5 ACU against a USD 1-3 idle target). If it is ever enabled, the worker distills idle conversations inline, a bounded number
    // per run: the worker role has no sqs:SendMessage, so it cannot enqueue. Same pattern as the daily
    // schedule (own role, sqs:SendMessage on the queue only); a sweep late by more than one interval is
    // dropped. Disabled keeps the schedule and its role, so enabling is a state change.
    this.distillSweep = new scheduler.Schedule(this, 'DistillSweep', {
      description: 'Foundry Ascent distillation sweep (inline, bounded; disabled by default)',
      schedule: scheduler.ScheduleExpression.rate(Duration.minutes(config.distillation.sweepIntervalMinutes)),
      enabled: config.distillation.sweepEnabled,
      target: new schedulerTargets.SqsSendMessage(props.jobsQueue, {
        input: scheduler.ScheduleTargetInput.fromText(LAMBDA_CONTRACT.worker.distillSweepMessage),
        retryAttempts: 2,
        maxEventAge: Duration.minutes(config.distillation.sweepIntervalMinutes),
      }),
    });

    // ---- Migrations custom resource -----------------------------------------------------------------------
    const providerLogGroup = new logs.LogGroup(this, 'MigrateProviderLogs', {
      retention: logRetention,
      removalPolicy: RemovalPolicy.DESTROY,
    });
    const migrateProvider = new cr.Provider(this, 'MigrateProvider', {
      onEventHandler: this.migrate.function,
      logGroup: providerLogGroup,
    });
    const migrations = new CustomResource(this, 'Migrations', {
      serviceToken: migrateProvider.serviceToken,
      resourceType: 'Custom::FoundryMigrations',
      properties: {
        version: props.appVersion,
        migrationsChecksum: migrationsChecksum(assets.migrationsDir),
      },
    });
    this.api.node.addDependency(migrations);
    this.worker.node.addDependency(migrations);
    this.insights.node.addDependency(migrations);
    acknowledge(
      migrateProvider.node.findChild('framework-onEvent'),
      {
        id: 'AwsSolutions-L1',
        reason:
          'AWS CDK selects the runtime for its migration provider framework and updates it with the framework code.',
      },
      {
        id: managedPolicy('service-role/AWSLambdaBasicExecutionRole'),
        reason:
          'CDK custom-resource provider framework function (aws-cdk-lib managed); it only relays CloudFormation events to FoundryAscent-Migrate and writes its own logs.',
      },
      {
        id: wildcardResource(this, `${this.migrate.function.functionArn}:*`),
        reason:
          'Generated by the provider framework so it can invoke any version/alias of the single migrate function; the function itself is pinned.',
      },
    );

    // ---- API Function URL ------------------------------------------------------------------------------------
    this.functionUrl = this.api.function.addFunctionUrl({
      authType: lambda.FunctionUrlAuthType.AWS_IAM,
      invokeMode: lambda.InvokeMode.RESPONSE_STREAM,
    });

    // ---- Site bucket ------------------------------------------------------------------------------------------
    this.siteBucket = new s3.Bucket(this, 'SiteBucket', {
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      objectOwnership: s3.ObjectOwnership.BUCKET_OWNER_ENFORCED,
      encryption: s3.BucketEncryption.S3_MANAGED,
      enforceSSL: true,
      minimumTLSVersion: 1.2,
      versioned: false,
      removalPolicy: RemovalPolicy.RETAIN_ON_UPDATE_OR_DELETE,
    });
    acknowledge(this.siteBucket, {
      id: 'AwsSolutions-S1',
      reason:
        'Holds only the public SPA build. Reads come solely from CloudFront (OAC) and writes solely from the BucketDeployment; logging into the Data stack bucket would need a cross-stack bucket-policy cycle.',
    });

    // ---- CloudFront -------------------------------------------------------------------------------------------
    const securityHeaders = createSecurityHeadersPolicy(this, 'SecurityHeaders', {
      uploadOrigin: documentsUploadOrigin(props.documentsBucket.bucketName, this.region),
      recordingsOrigin: documentsUploadOrigin(props.recordingsBucket.bucketName, this.region),
      speechToTextOrigin: speechToTextOrigin(config.region),
      ...(config.media.face.provider === 'none' ? {} : { face: config.media.face.csp }),
    });
    const spaRewrite = createViewerRequestFunction(
      this,
      'SpaRewriteFunction',
      SPA_REWRITE_CODE,
      'SPA routing: extension-less paths -> /index.html',
    );
    const apiViewerRequest = createViewerRequestFunction(
      this,
      'ApiViewerRequestFunction',
      API_VIEWER_REQUEST_CODE,
      'Pass the trusted viewer IP and Host to the API',
    );

    const certificate = props.siteDomain
      ? acm.Certificate.fromCertificateArn(this, 'SiteCertificate', props.siteDomain.certificateArn)
      : undefined;

    this.distribution = new cloudfront.Distribution(this, 'Distribution', {
      comment: 'Foundry Ascent',
      defaultRootObject: 'index.html',
      priceClass: cloudfront.PriceClass.PRICE_CLASS_100,
      httpVersion: cloudfront.HttpVersion.HTTP2_AND_3,
      enableIpv6: true,
      ...(props.siteDomain && certificate
        ? {
            domainNames: [props.siteDomain.domainName],
            certificate,
            minimumProtocolVersion: cloudfront.SecurityPolicyProtocol.TLS_V1_2_2021,
          }
        : {}),
      defaultBehavior: {
        origin: origins.S3BucketOrigin.withOriginAccessControl(this.siteBucket),
        viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
        allowedMethods: cloudfront.AllowedMethods.ALLOW_GET_HEAD,
        cachedMethods: cloudfront.CachedMethods.CACHE_GET_HEAD,
        compress: true,
        cachePolicy: cloudfront.CachePolicy.CACHING_OPTIMIZED,
        responseHeadersPolicy: securityHeaders,
        functionAssociations: [
          { function: spaRewrite, eventType: cloudfront.FunctionEventType.VIEWER_REQUEST },
        ],
      },
      additionalBehaviors: {
        '/api/*': {
          origin: origins.FunctionUrlOrigin.withOriginAccessControl(this.functionUrl, {
            // 60 s (the most the default quota allows) instead of the 30 s default: a request may wait up
            // to API_DB_RESUME_BUDGET_SECONDS for Aurora to resume before its first byte.
            readTimeout: Duration.seconds(API_ORIGIN_READ_TIMEOUT_SECONDS),
          }),
          viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.HTTPS_ONLY,
          allowedMethods: cloudfront.AllowedMethods.ALLOW_ALL,
          // Compression would buffer text/event-stream turn streams.
          compress: false,
          cachePolicy: cloudfront.CachePolicy.CACHING_DISABLED,
          originRequestPolicy: cloudfront.OriginRequestPolicy.ALL_VIEWER_EXCEPT_HOST_HEADER,
          responseHeadersPolicy: securityHeaders,
          functionAssociations: [
            { function: apiViewerRequest, eventType: cloudfront.FunctionEventType.VIEWER_REQUEST },
          ],
        },
      },
    });

    // Since October 2025 a Function URL call needs lambda:InvokeFunction as well as lambda:InvokeFunctionUrl.
    // FunctionUrlOrigin.withOriginAccessControl grants both (aws-cdk-lib >= 2.273.0), each limited to this
    // distribution, and the InvokeFunction one to Function URL invocations (InvokedViaFunctionUrl).

    acknowledge(
      this.distribution,
      {
        id: 'AwsSolutions-CFR1',
        reason:
          'The platform serves partner universities in several countries; no geography is excluded by policy.',
      },
      {
        id: 'AwsSolutions-CFR2',
        reason:
          'wafv2:CreateWebACL is denied by FoundryAscent-Boundary (cost guardrail). Abuse controls live in the API: per-IP sign-in lockout (keyed on the CloudFront-set viewer IP), per-principal turn rate limits, per-principal and global daily AI spend caps, optional reserved concurrency.',
      },
      {
        id: 'AwsSolutions-CFR3',
        reason:
          'Standard logging v1 needs an ACL-enabled bucket, which conflicts with BucketOwnerEnforced everywhere. Requests are traced in the API logs (request id per line) and the 5xx-rate alarm covers availability.',
      },
      ...(props.siteDomain
        ? []
        : [
            {
              id: 'AwsSolutions-CFR4',
              reason:
                'Without a custom domain the distribution uses the *.cloudfront.net certificate, whose security policy CloudFront fixes at TLSv1. Passing siteDomainName + siteCertificateArn enforces TLSv1.2_2021.',
            },
          ]),
    );

    // ---- Site deployment ---------------------------------------------------------------------------------------
    // Two passes over the same build: content-hashed assets first (immutable), then everything else
    // (index.html last, always revalidated). `include`/`exclude` keep each pass's prune to its own files.
    const deploymentLogs = new logs.LogGroup(this, 'SiteDeploymentLogs', {
      retention: logRetention,
      removalPolicy: RemovalPolicy.DESTROY,
    });
    const siteSource = s3deploy.Source.asset(assets.webDist);
    // Assets are never pruned: an older index.html still cached by a browser or by CloudFront (until the
    // shell's invalidation completes) references the previous build's hashed files, which must stay.
    const deployAssets = new s3deploy.BucketDeployment(this, 'DeploySiteAssets', {
      sources: [siteSource],
      destinationBucket: this.siteBucket,
      exclude: ['*'],
      include: ['assets/*'],
      prune: false,
      cacheControl: [s3deploy.CacheControl.fromString(IMMUTABLE_CACHE)],
      memoryLimit: 512,
      logGroup: deploymentLogs,
      outputObjectKeys: false,
    });
    const deployShell = new s3deploy.BucketDeployment(this, 'DeploySiteShell', {
      sources: [siteSource],
      destinationBucket: this.siteBucket,
      exclude: ['assets/*'],
      prune: true,
      cacheControl: [s3deploy.CacheControl.fromString(REVALIDATE_CACHE)],
      distribution: this.distribution,
      distributionPaths: ['/*'],
      memoryLimit: 512,
      logGroup: deploymentLogs,
      outputObjectKeys: false,
    });
    // Publish the new SPA only after migrations succeeded, like the functions; shell after assets. Both wait
    // for the distribution update (security headers such as the CSP, behaviours), so a new build is never
    // served under the previous distribution configuration.
    deployAssets.node.addDependency(migrations);
    deployAssets.node.addDependency(this.distribution);
    deployShell.node.addDependency(this.distribution);
    deployShell.node.addDependency(deployAssets);

    // Both deployments share one singleton handler (aws-cdk-lib managed); acknowledge its findings once.
    const deploymentRole = deployShell.handlerRole;
    const deploymentHandler = deploymentRole.node.scope;
    if (!deploymentHandler) throw new Error('BucketDeployment handler role has no parent construct');
    const stagingBucketObjects = `arn:${this.partition}:s3:::cdk-hnb659fds-assets-${this.account}-${this.region}/*`;
    acknowledge(
      deploymentRole,
      {
        id: managedPolicy('service-role/AWSLambdaBasicExecutionRole'),
        reason:
          'BucketDeployment handler (aws-cdk-lib managed singleton); the managed policy only lets it write its own logs.',
      },
      ...['s3:GetBucket*', 's3:GetObject*', 's3:List*', 's3:Abort*', 's3:DeleteObject*'].map((action) => ({
        id: wildcardAction(action),
        reason:
          'Generated by BucketDeployment (aws s3 sync with prune) and scoped to the CDK asset staging bucket and the site bucket only.',
      })),
      {
        id: wildcardResource(this, stagingBucketObjects),
        reason:
          'Reads the zipped SPA build from the CDK bootstrap asset bucket (object keys are content hashes).',
      },
      {
        id: wildcardResource(this, `${this.siteBucket.bucketArn}/*`),
        reason: 'Syncs (writes and prunes) every object of the site bucket, which holds only the SPA build.',
      },
      {
        id: wildcardResource(this, '*'),
        reason:
          'cloudfront:CreateInvalidation/GetInvalidation are granted on * by BucketDeployment; invalidating the cache is the only effect.',
      },
    );
    acknowledge(deploymentHandler, {
      id: 'AwsSolutions-L1',
      reason:
        'The BucketDeployment handler runtime (Python, AWS CLI layer) is chosen and upgraded by aws-cdk-lib together with its bundled AWS CLI; it is not application code.',
    });

    // ---- Alarms -------------------------------------------------------------------------------------------------
    // No KMS key: CloudWatch alarm actions cannot publish to a topic encrypted with the AWS-managed aws/sns
    // key, and customer keys are denied by the boundary. The topic carries alarm metadata only.
    this.alarmTopic = new sns.Topic(this, 'AlarmTopic', {
      topicName: NAMES.alarmTopic,
      displayName: 'Foundry Ascent alarms',
      enforceSSL: true,
    });
    this.alarmTopic.addToResourcePolicy(
      new iam.PolicyStatement({
        sid: 'AllowCloudWatchAlarms',
        principals: [new iam.ServicePrincipal('cloudwatch.amazonaws.com')],
        actions: ['sns:Publish'],
        resources: [this.alarmTopic.topicArn],
        conditions: {
          StringEquals: { 'aws:SourceAccount': Aws.ACCOUNT_ID },
          ArnLike: {
            'aws:SourceArn': `arn:${Aws.PARTITION}:cloudwatch:${Aws.REGION}:${Aws.ACCOUNT_ID}:alarm:*`,
          },
        },
      }),
    );
    const alarmAction = new cwActions.SnsAction(this.alarmTopic);
    const fiveMinutes = Duration.minutes(5);
    const alarms: cloudwatch.Alarm[] = [
      new cloudwatch.Alarm(this, 'ApiErrorsAlarm', {
        alarmName: 'FoundryAscent-Api-Errors',
        alarmDescription: 'API Lambda invocations failed (unhandled errors or timeouts)',
        metric: this.api.function.metricErrors({ period: fiveMinutes, statistic: cloudwatch.Stats.SUM }),
        threshold: 1,
        evaluationPeriods: 1,
        comparisonOperator: cloudwatch.ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
        treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
      }),
      new cloudwatch.Alarm(this, 'ApiThrottlesAlarm', {
        alarmName: 'FoundryAscent-Api-Throttles',
        alarmDescription: 'API Lambda throttled (account or reserved concurrency exhausted)',
        metric: this.api.function.metricThrottles({ period: fiveMinutes, statistic: cloudwatch.Stats.SUM }),
        threshold: 1,
        evaluationPeriods: 1,
        comparisonOperator: cloudwatch.ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
        treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
      }),
      new cloudwatch.Alarm(this, 'WorkerErrorsAlarm', {
        alarmName: 'FoundryAscent-Worker-Errors',
        alarmDescription: 'Worker Lambda invocations failed',
        metric: this.worker.function.metricErrors({ period: fiveMinutes, statistic: cloudwatch.Stats.SUM }),
        threshold: 1,
        evaluationPeriods: 1,
        comparisonOperator: cloudwatch.ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
        treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
      }),
      new cloudwatch.Alarm(this, 'JobsDlqAlarm', {
        alarmName: 'FoundryAscent-Jobs-DLQ-NotEmpty',
        alarmDescription: 'Jobs failed 3 times and were moved to the dead-letter queue',
        metric: props.jobsDeadLetterQueue.metricApproximateNumberOfMessagesVisible({
          period: fiveMinutes,
          statistic: cloudwatch.Stats.MAXIMUM,
        }),
        threshold: 0,
        evaluationPeriods: 1,
        comparisonOperator: cloudwatch.ComparisonOperator.GREATER_THAN_THRESHOLD,
        treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
      }),
      new cloudwatch.Alarm(this, 'CloudFront5xxAlarm', {
        alarmName: 'FoundryAscent-CloudFront-5xxRate',
        alarmDescription:
          'More than 5% of viewer requests returned 5xx in 2 of the last 3 five-minute periods',
        // CloudFront publishes with dimensions DistributionId + Region=Global; Distribution.metric5xxErrorRate()
        // only sets DistributionId, which matches no data, so the metric is spelled out.
        metric: new cloudwatch.Metric({
          namespace: 'AWS/CloudFront',
          metricName: '5xxErrorRate',
          dimensionsMap: { DistributionId: this.distribution.distributionId, Region: 'Global' },
          period: fiveMinutes,
          statistic: cloudwatch.Stats.AVERAGE,
        }),
        threshold: 5,
        evaluationPeriods: 3,
        datapointsToAlarm: 2,
        comparisonOperator: cloudwatch.ComparisonOperator.GREATER_THAN_THRESHOLD,
        treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
      }),
    ];
    if (config.speech.enabled) {
      // Backstops for the in-app speech metering: every synthesis is priced into usage_ledger and checked
      // against the daily caps first, so these fire only if that path is bypassed or the caps were raised.
      // The hourly alarm catches a burst; the daily one a steady leak below the burst threshold. Both are
      // priced at the costliest engine a listed voice can be billed on: a persona's voice may lack the
      // deployment's engine (Tiffany is generative only), and Polly then bills it on another.
      const { dailyAlarmUsd } = config.speech;
      const { engine } = SPEECH_VOICES.costliest;
      const pollyCharacters = (period: Duration): cloudwatch.Metric =>
        new cloudwatch.Metric({
          namespace: 'AWS/Polly',
          metricName: 'RequestCharacters',
          dimensionsMap: { Operation: 'SynthesizeSpeech' },
          period,
          statistic: cloudwatch.Stats.SUM,
        });
      const usdFor = (characters: number): string => speechUsdAtMost(characters).toFixed(2);
      const perDay = speechAlarmCharactersPerDay(dailyAlarmUsd);
      alarms.push(
        new cloudwatch.Alarm(this, 'SpeechCharactersAlarm', {
          alarmName: 'FoundryAscent-Speech-Characters',
          alarmDescription: `More than ${String(SPEECH_ALARM_CHARACTERS_PER_HOUR)} characters synthesized by Amazon Polly in one hour (at most USD ${usdFor(SPEECH_ALARM_CHARACTERS_PER_HOUR)}, at the ${engine} price, the costliest engine a listed voice is billed on)`,
          metric: pollyCharacters(Duration.hours(1)),
          threshold: SPEECH_ALARM_CHARACTERS_PER_HOUR,
          evaluationPeriods: 1,
          comparisonOperator: cloudwatch.ComparisonOperator.GREATER_THAN_THRESHOLD,
          treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
        }),
        new cloudwatch.Alarm(this, 'SpeechCharactersDailyAlarm', {
          alarmName: 'FoundryAscent-Speech-Characters-Daily',
          alarmDescription: `More than ${String(perDay)} characters synthesized by Amazon Polly in one day (at most USD ${usdFor(perDay)}, at the ${engine} price, the costliest engine a listed voice is billed on: the global daily AI cap speech is metered against)`,
          metric: pollyCharacters(Duration.days(1)),
          threshold: perDay,
          evaluationPeriods: 1,
          comparisonOperator: cloudwatch.ComparisonOperator.GREATER_THAN_THRESHOLD,
          treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
        }),
      );
    }
    for (const alarm of alarms) alarm.addAlarmAction(alarmAction);

    // ---- Outputs -----------------------------------------------------------------------------------------------
    new CfnOutput(this, 'SiteUrl', {
      value: siteOrigin ?? `https://${this.distribution.distributionDomainName}`,
      description: 'Public URL of the web app',
    });
    new CfnOutput(this, 'DistributionId', { value: this.distribution.distributionId });
    new CfnOutput(this, 'ApiFunctionName', { value: this.api.function.functionName });
    new CfnOutput(this, 'ClusterArn', { value: props.cluster.clusterArn });
    new CfnOutput(this, 'SecretArn', { value: props.clusterSecret.secretArn });
    new CfnOutput(this, 'DocumentsBucket', { value: props.documentsBucket.bucketName });
    new CfnOutput(this, 'RecordingsBucket', { value: props.recordingsBucket.bucketName });
    new CfnOutput(this, 'JobsQueueUrl', { value: props.jobsQueue.queueUrl });
    new CfnOutput(this, 'AlarmTopicArn', { value: this.alarmTopic.topicArn });
  }
}

/**
 * The /api/* timing invariants, checked at synth time: the database resume budget plus headroom fits in
 * the CloudFront origin read timeout and in the API Lambda timeout, and SSE keep-alives come well before
 * the read timeout.
 */
/** Every function role of the runtime contract (apps/api/lambda-contract.json `environment`, besides `common`). */
const LAMBDA_ROLES: readonly LambdaRole[] = ['api', 'worker', 'migrate', 'insights'];

/**
 * What the API assumes when one of these variables is absent from its environment (apps/api/src/config.ts defaults):
 * the face's LITE voicing, the persona's own face, offered to everyone. A value equal to this changes nothing whether
 * or not the variable reaches the API, so it may be set before apps/api/lambda-contract.json lists the variable; any
 * other value must be delivered.
 */
export const API_ASSUMES_WHEN_ABSENT: Readonly<Record<string, string>> = {
  MEDIA_FACE_MODE: 'lite',
  MEDIA_FACE_AVATAR_ID: '',
  MEDIA_FACE_VOICE_ID: '',
  MEDIA_FACE_AUDIENCE: 'everyone',
  MEDIA_FACE_LITE_ROUTE: 'server',
};

/**
 * Refuses a synth that would drop a configured value: each function receives only the variables its runtime-contract
 * role lists (`environmentFor`), so a value no role lists never reaches a function. Allowed only when the value is
 * what the API assumes without it (`absentMeans`).
 */
export function assertEveryValueDelivered(
  values: Readonly<Record<string, string>>,
  delivered: ReadonlySet<string>,
  absentMeans: Readonly<Record<string, string>> = API_ASSUMES_WHEN_ABSENT,
): void {
  const dropped = Object.entries(values)
    .filter(([name, value]) => !delivered.has(name) && absentMeans[name] !== value)
    .map(([name]) => name);
  if (dropped.length > 0) {
    throw new Error(
      `No function would receive ${dropped.join(', ')}: apps/api/lambda-contract.json lists ${dropped.length === 1 ? 'it' : 'them'} for no role, so the configured value would be silently dropped. List ${dropped.length === 1 ? 'it' : 'them'} under environment.api (the API reads ${dropped.length === 1 ? 'it' : 'them'}) or remove the value.`,
    );
  }
}

/**
 * The face's voicing for the API (`MEDIA_FACE_MODE`, `MEDIA_FACE_AVATAR_ID`, `MEDIA_FACE_VOICE_ID`,
 * `MEDIA_FACE_AUDIENCE`, `MEDIA_FACE_LITE_ROUTE`; config `media.face`). An absent stock avatar or voice is the empty string, which the API reads
 * as unset. Like every other variable, each reaches a function only when apps/api/lambda-contract.json lists it for
 * that function's role (`environmentFor`); until it does, synth refuses any value other than the LITE defaults
 * (`assertEveryValueDelivered`).
 */
export function mediaFaceEnvironment(face: PlatformConfig['media']['face']): Record<string, string> {
  return {
    MEDIA_FACE_MODE: face.mode,
    MEDIA_FACE_AVATAR_ID: face.stock?.avatarId ?? '',
    MEDIA_FACE_VOICE_ID: face.stock?.voiceId ?? '',
    MEDIA_FACE_AUDIENCE: face.audience,
    MEDIA_FACE_LITE_ROUTE: face.liteRoute,
  };
}

export function assertTiming(apiTimeoutSeconds: number): void {
  const needed = API_DB_RESUME_BUDGET_SECONDS + API_TIMING_MARGIN_SECONDS;
  if (needed > API_ORIGIN_READ_TIMEOUT_SECONDS) {
    throw new Error(
      `API resume budget ${String(API_DB_RESUME_BUDGET_SECONDS)} s + ${String(API_TIMING_MARGIN_SECONDS)} s margin exceeds the ${String(API_ORIGIN_READ_TIMEOUT_SECONDS)} s CloudFront origin read timeout`,
    );
  }
  if (needed > apiTimeoutSeconds) {
    throw new Error(
      `API resume budget ${String(API_DB_RESUME_BUDGET_SECONDS)} s + ${String(API_TIMING_MARGIN_SECONDS)} s margin exceeds the ${String(apiTimeoutSeconds)} s API Lambda timeout`,
    );
  }
  if (API_SSE_KEEP_ALIVE_SECONDS * 2 > API_ORIGIN_READ_TIMEOUT_SECONDS) {
    throw new Error('SSE keep-alives must come at least twice per CloudFront origin read timeout');
  }
}
