import { readFileSync } from 'node:fs';

import { Match } from 'aws-cdk-lib/assertions';
import { describe, expect, it } from 'vitest';
import { contentSecurityPolicy, documentsUploadOrigin, speechToTextOrigin } from '../src/constructs/edge.js';
import { ESM_REQUIRE_SHIM } from '../src/constructs/platform-function.js';
import {
  API_DB_RESUME_BUDGET_SECONDS,
  API_ORIGIN_READ_TIMEOUT_SECONDS,
  API_SSE_KEEP_ALIVE_SECONDS,
  JOBS_MAX_RECEIVE_COUNT,
  SPEECH_ALARM_CHARACTERS_PER_HOUR,
  speechAlarmCharactersPerDay,
  VIEWER_HOST_HEADER,
  VIEWER_IP_HEADER,
} from '../src/lib/constants.js';
import { environmentNames } from '../src/lib/lambda-contract.js';
import {
  API_ASSUMES_WHEN_ABSENT,
  assertEveryValueDelivered,
  assertTiming,
  mediaFaceEnvironment,
} from '../src/stacks/app-stack.js';
import { loadConfig } from '../src/config.js';
import { effectiveModels } from '../src/lib/models.js';
import { migrationsChecksum } from '../src/lib/migrations.js';
import { MIGRATIONS_DIR } from '../src/paths.js';
import { SPEECH_VOICES_FILE } from '../src/lib/speech-voices.js';
import {
  defaultSynth,
  functionPolicyStatements,
  resources,
  resourcesOfType,
  synthesize,
  type Synthesized,
} from './helpers.js';

const FUNCTIONS = [
  ['FoundryAscent-Api', 'api'],
  ['FoundryAscent-Worker', 'worker'],
  ['FoundryAscent-Migrate', 'migrate'],
  ['FoundryAscent-Insights', 'insights'],
] as const;

type Props = Record<string, unknown>;

const TRANSCRIBE_ORIGIN = 'wss://transcribestreaming.us-east-1.amazonaws.com:8443';
const RECORDINGS_ORIGIN = 'https://recordings-bucket.s3.us-east-1.amazonaws.com';
const testPolicy = (): string =>
  contentSecurityPolicy({
    uploadOrigin: documentsUploadOrigin('docs-bucket', 'us-east-1'),
    recordingsOrigin: documentsUploadOrigin('recordings-bucket', 'us-east-1'),
    speechToTextOrigin: speechToTextOrigin('us-east-1'),
  });
const actionsOf = (statement: Props): string[] =>
  Array.isArray(statement.Action) ? (statement.Action as string[]) : [statement.Action as string];

/** Asymmetric matcher for logical ids (typed `unknown` instead of jest's `any`). */
const startsWith = (prefix: string): unknown => expect.stringMatching(new RegExp(`^${prefix}`));

describe('FoundryAscent-App', () => {
  const synth = defaultSynth();
  const template = synth.templates.app;
  const models = effectiveModels(synth.config.models);
  const all = resources(template);

  const fn = (name: string): [string, Props] => {
    const found = resourcesOfType(template, 'AWS::Lambda::Function').find(([, p]) => p.FunctionName === name);
    if (!found) throw new Error(`function ${name} not found`);
    return found;
  };
  const envOf = (name: string): Record<string, unknown> =>
    (fn(name)[1].Environment as { Variables: Record<string, unknown> } | undefined)?.Variables ?? {};
  const rolePolicyStatements = (functionName: string): Props[] =>
    functionPolicyStatements(template, functionName);

  describe('Lambda functions', () => {
    it.each([
      // One full vCPU for the API (Lambda CPU scales with memory): see production.json api.note.
      ['FoundryAscent-Api', 1769, 60],
      ['FoundryAscent-Worker', 1024, 120],
      ['FoundryAscent-Migrate', 1024, 600],
      ['FoundryAscent-Insights', 1024, 300],
    ])('%s runs Node 24 on ARM64 (%i MB, %i s) with source maps', (name, memory, timeout) => {
      const [, props] = fn(name);
      expect(props).toMatchObject({
        Runtime: 'nodejs24.x',
        Architectures: ['arm64'],
        Handler: 'index.handler',
        MemorySize: memory,
        Timeout: timeout,
      });
      expect(envOf(name).NODE_OPTIONS).toBe('--enable-source-maps');
    });

    it('reserves no concurrency by default (production.json: api.reservedConcurrency = null)', () => {
      expect(synth.config.api.reservedConcurrency).toBeNull();
      expect(synth.config.worker.reservedConcurrency).toBeNull();
      expect(fn('FoundryAscent-Api')[1]).not.toHaveProperty('ReservedConcurrentExecutions');
      expect(fn('FoundryAscent-Worker')[1]).not.toHaveProperty('ReservedConcurrentExecutions');
    });

    it('passes exactly the lambda-contract environment of each role', () => {
      // production.json names models.understand (ADR-0025): its variables, as the contract says, reach the API alone.
      const understand = {
        CORE_UNDERSTAND: 'on',
        MODEL_UNDERSTAND_ID: 'us.amazon.nova-2-lite-v1:0',
        MODEL_UNDERSTAND_SUMS_ID: 'us.anthropic.claude-haiku-4-5-20251001-v1:0',
      };
      for (const [name, role] of FUNCTIONS) {
        const env = envOf(name);
        expect(Object.keys(env).sort(), name).toEqual(
          [
            ...environmentNames(role),
            'NODE_OPTIONS',
            ...(role === 'api' ? Object.keys(understand) : []),
          ].sort(),
        );
        expect(env).toMatchObject({
          APP_ENV: 'production',
          APP_VERSION: 'test-sha',
          DB_DRIVER: 'dataapi',
          DB_NAME: 'foundry',
          MODEL_PROVIDER: 'bedrock',
          MODEL_PRIMARY_ID: models.primary,
          MODEL_FALLBACK_ID: models.fallback,
          MODEL_EMBEDDINGS_ID: models.embeddings,
          BEDROCK_REGION: 'us-east-1',
          HOME_TENANT_SLUG: 'ain',
        });
        // Never the pg driver in Lambda, and no SITE_ORIGIN without a custom domain (see README).
        expect(env).not.toHaveProperty('DATABASE_URL');
        expect(env).not.toHaveProperty('SITE_ORIGIN');
      }
      // Role-specific values: the owner's code hash reaches only the migrate function.
      expect(envOf('FoundryAscent-Migrate')).toMatchObject({
        OWNER_ACCESS_CODE_PREFIX: synth.config.owner.accessCodePrefix,
        OWNER_ACCESS_CODE_HASH: synth.config.owner.accessCodeHash,
        OWNER_DISPLAY_NAME: 'Platform Owner',
        HOME_TENANT_NAME: 'Ain Foundry',
      });
      expect(envOf('FoundryAscent-Api')).toMatchObject(understand);
      expect(envOf('FoundryAscent-Api')).not.toHaveProperty('OWNER_ACCESS_CODE_HASH');
      expect(envOf('FoundryAscent-Worker')).not.toHaveProperty('OWNER_ACCESS_CODE_HASH');
      expect(envOf('FoundryAscent-Api').DB_RESUME_BUDGET_MS).toBe(
        String(API_DB_RESUME_BUDGET_SECONDS * 1000),
      );
      expect(envOf('FoundryAscent-Worker').JOBS_MAX_RECEIVE_COUNT).toBe(String(JOBS_MAX_RECEIVE_COUNT));
      expect(envOf('FoundryAscent-Worker')).not.toHaveProperty('JOBS_QUEUE_URL');
      // Voice calls: only the API speaks, with the engine from production.json (neural default). Voices are
      // packages/core/speech-voices.json, which the API bundles, so no voice travels as a variable.
      expect(envOf('FoundryAscent-Api')).toMatchObject({ SPEECH_ENABLED: 'true', SPEECH_ENGINE: 'neural' });
      expect(envOf('FoundryAscent-Api')).not.toHaveProperty('SPEECH_DEFAULT_VOICE');
      for (const name of ['FoundryAscent-Worker', 'FoundryAscent-Migrate']) {
        expect(
          Object.keys(envOf(name)).filter((key) => key.startsWith('SPEECH_')),
          name,
        ).toEqual([]);
      }
    });

    it('reserves concurrency only when configured', () => {
      const config = loadConfig();
      const { templates } = synthesize(
        {},
        {
          ...config,
          api: { ...config.api, reservedConcurrency: 5 },
          worker: { reservedConcurrency: 2 },
        },
      );
      const reserved = (name: string): unknown =>
        resourcesOfType(templates.app, 'AWS::Lambda::Function').find(([, p]) => p.FunctionName === name)?.[1]
          .ReservedConcurrentExecutions;
      expect(reserved('FoundryAscent-Api')).toBe(5);
      expect(reserved('FoundryAscent-Worker')).toBe(2);
      expect(reserved('FoundryAscent-Migrate')).toBeUndefined();
    });

    it('bundles ESM with a require/__dirname shim', () => {
      expect(ESM_REQUIRE_SHIM).toContain('createRequire');
      expect(ESM_REQUIRE_SHIM).not.toMatch(/\b(const|let|var) (require|__dirname|__filename)\b/);
    });
  });

  describe('permissions', () => {
    it('attaches the Data stack access policies (database to all, documents and recordings to api and worker)', () => {
      const managed = (name: string): unknown[] => {
        const roleRef = (fn(name)[1].Role as { 'Fn::GetAtt': [string, string] })['Fn::GetAtt'][0];
        return (all[roleRef]?.Properties?.ManagedPolicyArns as unknown[] | undefined) ?? [];
      };
      const outputName = (value: unknown): string =>
        (value as { 'Fn::GetStackOutput': { OutputName: string } })['Fn::GetStackOutput'].OutputName;
      expect(managed('FoundryAscent-Api').map(outputName)).toEqual([
        expect.stringMatching(/DatabaseAccessPolicy/),
        expect.stringMatching(/DocumentsAccessPolicy/),
        expect.stringMatching(/RecordingsAccessPolicy/),
      ]);
      expect(managed('FoundryAscent-Worker').map(outputName)).toEqual([
        expect.stringMatching(/DatabaseAccessPolicy/),
        expect.stringMatching(/DocumentsAccessPolicy/),
        expect.stringMatching(/RecordingsAccessPolicy/),
      ]);
      expect(managed('FoundryAscent-Migrate').map(outputName)).toEqual([
        expect.stringMatching(/DatabaseAccessPolicy/),
      ]);
      expect(managed('FoundryAscent-Insights').map(outputName)).toEqual([
        expect.stringMatching(/DatabaseAccessPolicy/),
      ]);
    });

    it('gives the insights function nothing beyond the database and its own logs', () => {
      const actions = rolePolicyStatements('FoundryAscent-Insights').flatMap((s) =>
        Array.isArray(s.Action) ? (s.Action as string[]) : [s.Action as string],
      );
      expect(actions.sort()).toEqual(['logs:CreateLogStream', 'logs:PutLogEvents']);
      // No resource policy: only identities granted lambda:InvokeFunction (the ops-insights role) may invoke it.
      const [id] = fn('FoundryAscent-Insights');
      const permissions = resourcesOfType(template, 'AWS::Lambda::Permission').filter(([, p]) =>
        JSON.stringify(p.FunctionName).includes(id),
      );
      expect(permissions).toEqual([]);
    });

    it('lets the API send jobs and the worker consume them; migrate only embeds', () => {
      const actionsOf = (name: string): string[] =>
        rolePolicyStatements(name).flatMap((s) =>
          Array.isArray(s.Action) ? (s.Action as string[]) : [s.Action as string],
        );
      expect(actionsOf('FoundryAscent-Api')).toContain('sqs:SendMessage');
      expect(actionsOf('FoundryAscent-Api')).not.toContain('sqs:ReceiveMessage');
      expect(actionsOf('FoundryAscent-Worker')).toEqual(
        expect.arrayContaining(['sqs:ReceiveMessage', 'sqs:DeleteMessage']),
      );
      expect(actionsOf('FoundryAscent-Worker')).not.toContain('sqs:SendMessage');
      const migrate = actionsOf('FoundryAscent-Migrate');
      expect(migrate).toContain('bedrock:InvokeModel');
      expect(migrate).not.toContain('bedrock-mantle:CreateInference');
      expect(migrate).not.toContain('bedrock:InvokeModelWithResponseStream');
      expect(migrate.some((a) => a.startsWith('sqs:') || a.startsWith('s3:'))).toBe(false);
    });

    it('narrows documents access per role: api puts, deletes and signs venture-document reads, worker only reads', () => {
      const denied = (name: string): string[] =>
        rolePolicyStatements(name)
          .filter((s) => s.Effect === 'Deny')
          .flatMap((s) => (Array.isArray(s.Action) ? (s.Action as string[]) : [s.Action as string]));
      expect(denied('FoundryAscent-Api')).toEqual(['s3:GetObject']);
      // The worker: documents read-only, and recordings delete-only (the daily purge).
      const workerDenies = rolePolicyStatements('FoundryAscent-Worker').filter((s) => s.Effect === 'Deny');
      expect(workerDenies.map((s) => [s.Sid, actionsOf(s).sort()])).toEqual([
        ['RecordingsWorkerDeletesOnly', ['s3:GetObject', 's3:PutObject']],
        ['DocumentsWorkerReadOnly', ['s3:DeleteObject', 's3:PutObject']],
      ]);
      expect(denied('FoundryAscent-Migrate')).toEqual([]);
      const deny = rolePolicyStatements('FoundryAscent-Api').find((s) => s.Effect === 'Deny');
      // An allow-list: the api may sign GETs of venture documents (the document viewer) and of call recordings (their
      // replays, ADR-0023), and nothing else.
      expect(deny?.Resource).toBeUndefined();
      const allowed = deny?.NotResource as unknown[];
      expect(allowed).toHaveLength(2);
      const suffixes = allowed.map((resource) => {
        const text = JSON.stringify(resource);
        expect(text).toContain('FoundryAscent-Data');
        return /"(\/tenants\/[^"]*)"\]\]\}/.exec(text)?.[1] ?? '';
      });
      expect(suffixes).toEqual(['/tenants/*/ventures/*/documents/*', '/tenants/*/recordings/*']);
      expect(JSON.stringify(allowed[0])).toMatch(/PublishOutputRefDocumentsBucket/);
      expect(JSON.stringify(allowed[1])).toMatch(/PublishOutputRefRecordingsBucket/);
      // IAM's wildcard match of an object key against an allowed pattern.
      const readable = (suffix: string, key: string): boolean =>
        new RegExp(`^${suffix.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}$`).test(key);
      const [documents = '', recordings = ''] = suffixes;
      expect(readable(documents, '/tenants/t1/ventures/v1/documents/d1/notes.md')).toBe(true);
      expect(readable(documents, '/tenants/t1/personas/p1/library/handbook.md')).toBe(false);
      expect(readable(documents, '/tenants/t1/exports/e1/archive.zip')).toBe(false);
      expect(readable(documents, '/tenants/t1/other/y')).toBe(false);
      expect(readable(recordings, '/tenants/t1/ventures/v1/sessions/s1/recordings/r1/call.webm')).toBe(true);
    });

    it('lets only the API synthesize speech with Amazon Polly, pinned to the platform region', () => {
      const polly = (name: string): Props[] =>
        rolePolicyStatements(name).filter((s) =>
          (Array.isArray(s.Action) ? (s.Action as string[]) : [s.Action as string]).some((a) =>
            a.startsWith('polly:'),
          ),
        );
      expect(polly('FoundryAscent-Api')).toEqual([
        {
          Sid: 'PollySpeech',
          Effect: 'Allow',
          Action: ['polly:DescribeVoices', 'polly:SynthesizeSpeech'],
          // Neither action has resource-level permissions without a lexicon; the region condition narrows it.
          Resource: '*',
          Condition: { StringEquals: { 'aws:RequestedRegion': 'us-east-1' } },
        },
      ]);
      expect(polly('FoundryAscent-Worker')).toEqual([]);
      expect(polly('FoundryAscent-Migrate')).toEqual([]);
      // Synthesis and voice listing only: no lexicon writes, no asynchronous tasks writing to S3.
      const pollyActions = rolePolicyStatements('FoundryAscent-Api')
        .flatMap((s) => (Array.isArray(s.Action) ? (s.Action as string[]) : [s.Action as string]))
        .filter((a) => a.startsWith('polly:'));
      expect(pollyActions.sort()).toEqual(['polly:DescribeVoices', 'polly:SynthesizeSpeech']);
    });

    it('lets only the API read the face and voice vendors’ keys as shipped (the sandbox stock face, the ElevenLabs stock voice)', () => {
      const secrets = (name: string): Props[] =>
        rolePolicyStatements(name).filter((s) => actionsOf(s).some((a) => a.startsWith('secretsmanager:')));
      const api = secrets('FoundryAscent-Api');
      expect(api.flatMap(actionsOf)).toEqual(['secretsmanager:GetSecretValue']);
      expect(JSON.stringify(api)).toContain('foundry-ascent/media/heygen-??????');
      expect(JSON.stringify(api)).toContain('foundry-ascent/media/elevenlabs-??????');
      // Read only: never a write to either key.
      expect(JSON.stringify(api)).not.toMatch(/PutSecretValue|CreateSecret/);
      expect(secrets('FoundryAscent-Worker')).toEqual([]);
      expect(secrets('FoundryAscent-Migrate')).toEqual([]);
    });

    it('hands the API the ElevenLabs stock voice as shipped, with Polly (speech) on as its fallback', () => {
      const config = loadConfig();
      expect(config.media.voice).toEqual({
        provider: 'elevenlabs-stock',
        voiceId: 'AaOhDHYJ1XLZk74lXhdE',
        model: 'eleven_flash_v2_5',
        fallback: 'polly',
        fallbackVoiceId: 'Matthew',
        zeroRetention: false,
      });
      expect(config.speech.enabled).toBe(true);
      const api = resourcesOfType(template, 'AWS::Lambda::Function').find(
        ([, p]) => p.FunctionName === 'FoundryAscent-Api',
      )?.[1];
      expect((api?.Environment as { Variables: Record<string, unknown> }).Variables).toMatchObject({
        MEDIA_VOICE_PROVIDER: 'elevenlabs-stock',
        MEDIA_VOICE_ID: 'AaOhDHYJ1XLZk74lXhdE',
        MEDIA_VOICE_FALLBACK_VOICE_ID: 'Matthew',
        MEDIA_VOICE_MODEL: 'eleven_flash_v2_5',
        SPEECH_ENABLED: 'true',
      });
    });

    it('lets only the API read exactly the key of each digital-twin vendor it wires, and the CSP name the face’s room', () => {
      const config = loadConfig();
      const room = ['wss://heygen-feapbkvq.livekit.cloud', 'https://heygen-feapbkvq.livekit.cloud'];
      const { templates } = synthesize(
        {},
        {
          ...config,
          media: {
            face: {
              provider: 'heygen-liveavatar',
              sandbox: false,
              csp: { connect: room, media: [] },
              mode: 'lite',
              stock: null,
              audience: 'everyone',
              liteRoute: 'server',
            },
            voice: {
              provider: 'elevenlabs',
              model: 'eleven_flash_v2_5',
              zeroRetention: false,
              voiceId: null,
              fallback: 'polly',
              fallbackVoiceId: null,
            },
          },
        },
      );
      const statements = (name: string) =>
        functionPolicyStatements(templates.app, name).filter((s) =>
          actionsOf(s).some((a) => a.startsWith('secretsmanager:')),
        );
      const secretArn = (name: string) => ({
        'Fn::Join': [
          '',
          [
            'arn:',
            { Ref: 'AWS::Partition' },
            ':secretsmanager:us-east-1:',
            { Ref: 'AWS::AccountId' },
            `:secret:foundry-ascent/media/${name}-??????`,
          ],
        ],
      });
      expect(statements('FoundryAscent-Api')).toEqual([
        {
          Sid: 'MediaVendorKeys',
          Effect: 'Allow',
          Action: 'secretsmanager:GetSecretValue',
          // CDK sorts the resources.
          Resource: [secretArn('elevenlabs'), secretArn('heygen')],
        },
      ]);
      expect(statements('FoundryAscent-Worker')).toEqual([]);
      expect(statements('FoundryAscent-Migrate')).toEqual([]);
      const api = resourcesOfType(templates.app, 'AWS::Lambda::Function').find(
        ([, p]) => p.FunctionName === 'FoundryAscent-Api',
      )?.[1];
      expect((api?.Environment as { Variables: Record<string, unknown> }).Variables).toMatchObject({
        MEDIA_FACE_PROVIDER: 'heygen-liveavatar',
        MEDIA_VOICE_PROVIDER: 'elevenlabs',
      });
      const csp = JSON.stringify(resourcesOfType(templates.app, 'AWS::CloudFront::ResponseHeadersPolicy'));
      expect(csp).toContain(`${TRANSCRIBE_ORIGIN} ${room.join(' ')};`);
      expect(csp).not.toContain('*.livekit');
    });

    it('hands the API the face’s voicing (mode, stock avatar and voice, audience) from config media.face', () => {
      const WAYNE = 'dd73ea75-1218-4ef3-92ce-606d5f7fbc0a';
      const VOICE = '0f1e2d3c-4b5a-4968-8776-a5b4c3d2e1f0';
      const room = ['wss://heygen-feapbkvq.livekit.cloud', 'https://heygen-feapbkvq.livekit.cloud'];
      const config = loadConfig();
      // Shipped: the stock avatar Thomas (Friendly) in LITE, fed by the caller's page, platform admins only.
      expect(mediaFaceEnvironment(config.media.face)).toEqual({
        MEDIA_FACE_MODE: 'lite',
        MEDIA_FACE_AVATAR_ID: '6c2017bc-1eef-4071-ba70-0e9d5bcbf00f',
        MEDIA_FACE_VOICE_ID: '',
        MEDIA_FACE_AUDIENCE: 'admins',
        MEDIA_FACE_LITE_ROUTE: 'browser',
      });
      // Off (provider none): LITE defaults, no stock face, everyone (how faces behaved before FULL existed).
      expect(
        mediaFaceEnvironment({
          provider: 'none',
          sandbox: false,
          csp: { connect: [], media: [] },
          mode: 'lite',
          stock: null,
          audience: 'everyone',
          liteRoute: 'server',
        }),
      ).toEqual({
        MEDIA_FACE_MODE: 'lite',
        MEDIA_FACE_AVATAR_ID: '',
        MEDIA_FACE_VOICE_ID: '',
        MEDIA_FACE_AUDIENCE: 'everyone',
        MEDIA_FACE_LITE_ROUTE: 'server',
      });
      const full = {
        provider: 'heygen-liveavatar',
        sandbox: true,
        csp: { connect: room, media: [] },
        mode: 'full',
        stock: { avatarId: WAYNE, voiceId: VOICE },
        audience: 'admins',
        liteRoute: 'server',
      } as const;
      expect(mediaFaceEnvironment(full)).toEqual({
        MEDIA_FACE_MODE: 'full',
        MEDIA_FACE_AVATAR_ID: WAYNE,
        MEDIA_FACE_VOICE_ID: VOICE,
        MEDIA_FACE_AUDIENCE: 'admins',
        MEDIA_FACE_LITE_ROUTE: 'server',
      });
      expect(
        mediaFaceEnvironment({ ...full, stock: { avatarId: WAYNE, voiceId: null } }).MEDIA_FACE_VOICE_ID,
      ).toBe('');
      // Never dropped on the way to the API (stated without reading the contract): a FULL synth either hands the API
      // function every FULL value, or refuses and names the variables apps/api/lambda-contract.json must list.
      // face-environment.test.ts checks the first case with the four names listed.
      const fullConfig = { ...config, media: { ...config.media, face: full } };
      let synthesized: ReturnType<typeof synthesize> | undefined;
      let refusal: unknown;
      try {
        synthesized = synthesize({}, fullConfig);
      } catch (error) {
        refusal = error;
      }
      if (synthesized === undefined) {
        expect(String(refusal)).toMatch(/apps\/api\/lambda-contract\.json/);
        for (const key of Object.keys(mediaFaceEnvironment(full)))
          if (!environmentNames('api').includes(key)) expect(String(refusal)).toContain(key);
        // Shipped config stays deliverable: LITE values equal what the API assumes when a variable is absent.
        expect(() => synthesize({}, config)).not.toThrow();
        return;
      }
      const { templates } = synthesized;
      const apiVariables = (
        resourcesOfType(templates.app, 'AWS::Lambda::Function').find(
          ([, p]) => p.FunctionName === 'FoundryAscent-Api',
        )?.[1].Environment as { Variables: Record<string, unknown> }
      ).Variables;
      expect(apiVariables).toMatchObject({
        MEDIA_FACE_MODE: 'full',
        MEDIA_FACE_AVATAR_ID: WAYNE,
        MEDIA_FACE_VOICE_ID: VOICE,
        MEDIA_FACE_AUDIENCE: 'admins',
      });
      const secrets = functionPolicyStatements(templates.app, 'FoundryAscent-Api').filter((s) =>
        actionsOf(s).some((a) => a.startsWith('secretsmanager:')),
      );
      expect(secrets.flatMap(actionsOf)).toEqual(['secretsmanager:GetSecretValue']);
    });

    it('lets only the API presign Amazon Transcribe streaming URLs, pinned to the platform region', () => {
      const transcribe = (name: string): Props[] =>
        rolePolicyStatements(name).filter((s) => actionsOf(s).some((a) => a.startsWith('transcribe:')));
      expect(transcribe('FoundryAscent-Api')).toEqual([
        {
          Sid: 'TranscribeStreaming',
          Effect: 'Allow',
          Action: 'transcribe:StartStreamTranscriptionWebSocket',
          // The action has no resource types (Service Authorization Reference); the region condition narrows it.
          Resource: '*',
          Condition: { StringEquals: { 'aws:RequestedRegion': 'us-east-1' } },
        },
      ]);
      expect(transcribe('FoundryAscent-Worker')).toEqual([]);
      expect(transcribe('FoundryAscent-Migrate')).toEqual([]);
      // Streaming over the presigned WebSocket only: no batch jobs, vocabularies or HTTP/2 streams. Besides the
      // API, only the conversation lab's role (Foundation stack) holds it, for the app copy it runs on its runner.
      const holders = synth.all.flatMap((t) =>
        resourcesOfType(t, 'AWS::IAM::Policy').flatMap(([id, p]) =>
          (p.PolicyDocument as { Statement: Props[] }).Statement.flatMap(actionsOf)
            .filter((a) => a.startsWith('transcribe:'))
            .map((a) => `${id.replace(/[0-9A-F]{8}$/, '')}:${a}`),
        ),
      );
      expect(holders.filter((h) => !h.startsWith('ConversationLabPolicy:'))).toHaveLength(1);
      expect(holders.map((h) => h.split(':').slice(1).join(':'))).toEqual([
        'transcribe:StartStreamTranscriptionWebSocket',
        'transcribe:StartStreamTranscriptionWebSocket',
      ]);
      expect(holders).toContain('ConversationLabPolicy:transcribe:StartStreamTranscriptionWebSocket');
    });

    it('scopes each function role to its own log group (no AWS managed policies)', () => {
      for (const name of FUNCTIONS.map(([n]) => n)) {
        const logs = rolePolicyStatements(name).find(
          (s) => Array.isArray(s.Action) && (s.Action as string[]).includes('logs:PutLogEvents'),
        );
        expect(logs?.Resource).toEqual({ 'Fn::GetAtt': [expect.stringMatching(/LogGroup/), 'Arn'] });
      }
    });
  });

  describe('worker event source', () => {
    it('polls the jobs queue in batches of 5 with partial batch failures', () => {
      template.hasResourceProperties('AWS::Lambda::EventSourceMapping', {
        BatchSize: 5,
        FunctionResponseTypes: ['ReportBatchItemFailures'],
        ScalingConfig: { MaximumConcurrency: 2 },
        EventSourceArn: { 'Fn::GetStackOutput': Match.objectLike({ StackName: 'FoundryAscent-Data' }) },
      });
    });
  });

  describe('migrations custom resource', () => {
    it('re-runs on every version and migration change', () => {
      template.hasResourceProperties('Custom::FoundryMigrations', {
        ServiceToken: { 'Fn::GetAtt': [Match.stringLikeRegexp('^MigrateProviderframeworkonEvent'), 'Arn'] },
        version: 'test-sha',
        migrationsChecksum: migrationsChecksum(MIGRATIONS_DIR),
      });
    });

    it('runs before the API, worker, insights and site are updated', () => {
      const [migrationsId] =
        Object.entries(all).find(([, r]) => r.Type === 'Custom::FoundryMigrations') ?? [];
      expect(migrationsId).toBeDefined();
      for (const name of ['FoundryAscent-Api', 'FoundryAscent-Worker', 'FoundryAscent-Insights']) {
        const [id] = fn(name);
        expect(all[id]?.DependsOn, name).toContain(migrationsId);
      }
      const [urlId] = Object.entries(all).find(([, r]) => r.Type === 'AWS::Lambda::Url') ?? [];
      expect(all[urlId ?? '']?.DependsOn).toContain(migrationsId);
      const [assetsDeploymentId] =
        Object.entries(all).find(
          ([id, r]) => r.Type === 'Custom::CDKBucketDeployment' && id.startsWith('DeploySiteAssets'),
        ) ?? [];
      expect(all[assetsDeploymentId ?? '']?.DependsOn).toContain(migrationsId);
    });
  });

  describe('Function URL', () => {
    it('requires IAM auth and streams responses', () => {
      template.resourceCountIs('AWS::Lambda::Url', 1);
      template.hasResourceProperties('AWS::Lambda::Url', {
        AuthType: 'AWS_IAM',
        InvokeMode: 'RESPONSE_STREAM',
        TargetFunctionArn: { 'Fn::GetAtt': [fn('FoundryAscent-Api')[0], 'Arn'] },
        Cors: Match.absent(),
      });
    });

    it('lets only this distribution invoke it (InvokeFunctionUrl + InvokeFunction via URL)', () => {
      const distributionArn = Match.objectLike({
        'Fn::Join': [
          '',
          Match.arrayWith([Match.objectLike({ Ref: Match.stringLikeRegexp('^Distribution') })]),
        ],
      });
      template.hasResourceProperties('AWS::Lambda::Permission', {
        Action: 'lambda:InvokeFunctionUrl',
        Principal: 'cloudfront.amazonaws.com',
        SourceArn: distributionArn,
      });
      template.hasResourceProperties('AWS::Lambda::Permission', {
        Action: 'lambda:InvokeFunction',
        Principal: 'cloudfront.amazonaws.com',
        InvokedViaFunctionUrl: true,
        SourceArn: distributionArn,
      });
      for (const [, permission] of resourcesOfType(template, 'AWS::Lambda::Permission')) {
        expect(permission.Principal).toBe('cloudfront.amazonaws.com');
      }
    });
  });

  describe('CloudFront', () => {
    const [, distribution] = resourcesOfType(template, 'AWS::CloudFront::Distribution')[0] ?? ['', {}];
    const config = distribution.DistributionConfig as Props;

    it('uses two origin access controls (S3 and Lambda) that always sign', () => {
      template.resourceCountIs('AWS::CloudFront::OriginAccessControl', 2);
      template.hasResourceProperties('AWS::CloudFront::OriginAccessControl', {
        OriginAccessControlConfig: Match.objectLike({
          OriginAccessControlOriginType: 's3',
          SigningBehavior: 'always',
        }),
      });
      template.hasResourceProperties('AWS::CloudFront::OriginAccessControl', {
        OriginAccessControlConfig: Match.objectLike({
          OriginAccessControlOriginType: 'lambda',
          SigningBehavior: 'always',
        }),
      });
    });

    it('is HTTP/2+3, IPv6, price class 100, index.html root', () => {
      expect(config).toMatchObject({
        HttpVersion: 'http2and3',
        IPV6Enabled: true,
        PriceClass: 'PriceClass_100',
        DefaultRootObject: 'index.html',
      });
      // SPA routing is done by the viewer-request function, never by error pages (they would also
      // rewrite API 403/404s).
      expect(config.CustomErrorResponses).toBeUndefined();
    });

    it('serves the SPA from S3 with caching, compression, HTTPS redirect and the SPA rewrite', () => {
      expect(config.DefaultCacheBehavior).toMatchObject({
        ViewerProtocolPolicy: 'redirect-to-https',
        Compress: true,
        CachePolicyId: '658327ea-f89d-4fab-a63d-7e88639e58f6', // Managed-CachingOptimized
        AllowedMethods: ['GET', 'HEAD'],
        FunctionAssociations: [
          {
            EventType: 'viewer-request',
            FunctionARN: { 'Fn::GetAtt': [startsWith('SpaRewriteFunction'), 'FunctionARN'] },
          },
        ],
        ResponseHeadersPolicyId: { Ref: startsWith('SecurityHeaders') },
      });
    });

    it('routes /api/* to the Function URL uncached with all viewer headers except Host', () => {
      expect(config.CacheBehaviors).toEqual([
        expect.objectContaining({
          PathPattern: '/api/*',
          ViewerProtocolPolicy: 'https-only',
          CachePolicyId: '4135ea2d-6df8-44a3-9df3-4b5a84be39ad', // Managed-CachingDisabled
          OriginRequestPolicyId: 'b689b0a8-53d0-40ab-baf2-68738e2966ac', // Managed-AllViewerExceptHostHeader
          AllowedMethods: ['GET', 'HEAD', 'OPTIONS', 'PUT', 'PATCH', 'POST', 'DELETE'],
          Compress: false,
          ResponseHeadersPolicyId: { Ref: startsWith('SecurityHeaders') },
          FunctionAssociations: [
            {
              EventType: 'viewer-request',
              FunctionARN: { 'Fn::GetAtt': [startsWith('ApiViewerRequestFunction'), 'FunctionARN'] },
            },
          ],
        }),
      ]);
      const origins = config.Origins as Props[];
      expect(origins).toContainEqual(
        expect.objectContaining({
          CustomOriginConfig: {
            OriginProtocolPolicy: 'https-only',
            OriginReadTimeout: 60,
            OriginSSLProtocols: ['TLSv1.2'],
          },
        }),
      );
    });

    it('sends strict security headers on every response', () => {
      template.resourceCountIs('AWS::CloudFront::ResponseHeadersPolicy', 1);
      template.hasResourceProperties('AWS::CloudFront::ResponseHeadersPolicy', {
        ResponseHeadersPolicyConfig: Match.objectLike({
          SecurityHeadersConfig: {
            ContentSecurityPolicy: { ContentSecurityPolicy: Match.anyValue(), Override: true },
            StrictTransportSecurity: {
              AccessControlMaxAgeSec: 63_072_000,
              IncludeSubdomains: true,
              Preload: true,
              Override: true,
            },
            ContentTypeOptions: { Override: true },
            FrameOptions: { FrameOption: 'DENY', Override: true },
            ReferrerPolicy: { ReferrerPolicy: 'strict-origin-when-cross-origin', Override: true },
          },
          CustomHeadersConfig: {
            Items: [
              {
                Header: 'Permissions-Policy',
                // Voice calls need the microphone on this origin; the camera and geolocation stay off.
                Value: 'camera=(), microphone=(self), geolocation=()',
                Override: true,
              },
            ],
          },
        }),
      });
      expect(testPolicy()).toBe(
        "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; " +
          `media-src 'self' blob: ${RECORDINGS_ORIGIN}; font-src 'self' data:; ` +
          `connect-src 'self' https://docs-bucket.s3.us-east-1.amazonaws.com ${RECORDINGS_ORIGIN} ${TRANSCRIBE_ORIGIN}; ` +
          `frame-src 'self' ${RECORDINGS_ORIGIN}; ` +
          "frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'",
      );
    });

    it('lets calls stream to Transcribe, play speech from blob URLs, replay and save recordings, and nothing more', () => {
      expect(speechToTextOrigin('us-east-1')).toBe(TRANSCRIBE_ORIGIN);
      const directives = testPolicy().split('; ');
      // The only remote media: the recordings bucket, exactly (a founder replaying their own call, ADR-0023).
      expect(directives.filter((d) => d.startsWith('media-src'))).toEqual([
        `media-src 'self' blob: ${RECORDINGS_ORIGIN}`,
      ]);
      // Exactly three foreign origins: the documents bucket, the recordings bucket and Transcribe streaming (port 8443
      // included).
      expect(directives.find((d) => d.startsWith('connect-src'))?.split(' ')).toEqual([
        'connect-src',
        "'self'",
        'https://docs-bucket.s3.us-east-1.amazonaws.com',
        RECORDINGS_ORIGIN,
        TRANSCRIBE_ORIGIN,
      ]);
      // The only remote frame: the recordings bucket, exactly (a download saved from a hidden frame, ADR-0023).
      expect(directives.filter((d) => d.startsWith('frame-src'))).toEqual([
        `frame-src 'self' ${RECORDINGS_ORIGIN}`,
      ]);
      // The microphone's AudioWorklet is a same-origin static file, which script-src 'self' covers: no
      // worker-src, no blob: or remote script.
      expect(directives.some((d) => /^(child-src|worker-src) /.test(d))).toBe(false);
      expect(directives.find((d) => d.startsWith('script-src'))).toBe("script-src 'self'");
    });

    it('adds exactly the face’s room origins when a face is wired, and refuses a wildcard', () => {
      const withFace = contentSecurityPolicy({
        uploadOrigin: documentsUploadOrigin('docs-bucket', 'us-east-1'),
        recordingsOrigin: documentsUploadOrigin('recordings-bucket', 'us-east-1'),
        speechToTextOrigin: speechToTextOrigin('us-east-1'),
        face: { connect: ['wss://room.livekit.example'], media: ['https://media.example'] },
      }).split('; ');
      expect(
        withFace
          .find((d) => d.startsWith('connect-src'))
          ?.split(' ')
          .slice(-1),
      ).toEqual(['wss://room.livekit.example']);
      expect(withFace.find((d) => d.startsWith('media-src'))).toBe(
        `media-src 'self' blob: ${RECORDINGS_ORIGIN} https://media.example`,
      );
      // No face, or an empty one: the policy is unchanged.
      expect(
        contentSecurityPolicy({
          uploadOrigin: documentsUploadOrigin('docs-bucket', 'us-east-1'),
          recordingsOrigin: documentsUploadOrigin('recordings-bucket', 'us-east-1'),
          speechToTextOrigin: speechToTextOrigin('us-east-1'),
          face: { connect: [], media: [] },
        }),
      ).toBe(testPolicy());
      expect(() =>
        contentSecurityPolicy({
          uploadOrigin: documentsUploadOrigin('docs-bucket', 'us-east-1'),
          recordingsOrigin: documentsUploadOrigin('recordings-bucket', 'us-east-1'),
          speechToTextOrigin: speechToTextOrigin('us-east-1'),
          face: { connect: ['wss://*.livekit.cloud'], media: [] },
        }),
      ).toThrow(/exact origins/);
    });

    it('pins connect-src, media-src and frame-src to the exact bucket endpoints the presigned URLs use (no S3 wildcard)', () => {
      const [[, policy] = ['', {}]] = resourcesOfType(template, 'AWS::CloudFront::ResponseHeadersPolicy');
      const config = policy.ResponseHeadersPolicyConfig as Props;
      const csp = ((config.SecurityHeadersConfig as Props).ContentSecurityPolicy as Props)
        .ContentSecurityPolicy;
      // The bucket names come from the Data stack through weak references (Fn::GetStackOutput).
      const ref = (bucket: string): unknown => ({
        'Fn::GetStackOutput': {
          OutputName: expect.stringMatching(new RegExp(`^PublishOutputRef${bucket}Bucket`)) as unknown,
          Region: 'us-east-1',
          StackName: 'FoundryAscent-Data',
        },
      });
      const parts = (csp as { 'Fn::Join': [string, unknown[]] })['Fn::Join'][1];
      expect(parts).toEqual([
        expect.any(String),
        ref('Recordings'),
        expect.any(String),
        ref('Documents'),
        expect.any(String),
        ref('Recordings'),
        expect.any(String),
        ref('Recordings'),
        expect.any(String),
      ]);
      const rendered = parts
        .map((part) =>
          typeof part === 'string'
            ? part
            : JSON.stringify(part).includes('Recordings')
              ? '<recordings>'
              : '<documents>',
        )
        .join('');
      expect(rendered).toContain("media-src 'self' blob: https://<recordings>.s3.us-east-1.amazonaws.com;");
      // Then the shipped face's room (the vendor sandbox's LiveKit project, exact origins) and LITE's speak channel
      // (exactly its one origin: the stock face's page holds that socket).
      expect(rendered).toContain(
        `connect-src 'self' https://<documents>.s3.us-east-1.amazonaws.com https://<recordings>.s3.us-east-1.amazonaws.com ${TRANSCRIBE_ORIGIN} wss://heygen-feapbkvq.livekit.cloud https://heygen-feapbkvq.livekit.cloud wss://webrtc-signaling.heygen.io;`,
      );
      expect(rendered).toContain("frame-src 'self' https://<recordings>.s3.us-east-1.amazonaws.com;");
      expect(rendered.match(/webrtc-signaling/g)).toHaveLength(1);
      expect(rendered).not.toContain('*');
    });

    it('runs both edge functions on cloudfront-js-2.0', () => {
      template.resourceCountIs('AWS::CloudFront::Function', 2);
      for (const [, props] of resourcesOfType(template, 'AWS::CloudFront::Function')) {
        expect((props.FunctionConfig as Props).Runtime).toBe('cloudfront-js-2.0');
      }
      const apiFunction = resourcesOfType(template, 'AWS::CloudFront::Function').find(([id]) =>
        id.startsWith('ApiViewerRequest'),
      );
      expect(apiFunction?.[1].FunctionCode).toContain(VIEWER_HOST_HEADER);
      expect(apiFunction?.[1].FunctionCode).toContain(
        `headers['${VIEWER_IP_HEADER}'] = { value: event.viewer.ip }`,
      );
    });
  });

  describe('site deployment', () => {
    it('keeps the site bucket private and retained', () => {
      template.hasResource('AWS::S3::Bucket', {
        DeletionPolicy: 'RetainExceptOnCreate',
        UpdateReplacePolicy: 'Retain',
      });
      template.hasResourceProperties('AWS::S3::BucketPolicy', {
        PolicyDocument: {
          Statement: Match.arrayWith([
            Match.objectLike({
              Effect: 'Allow',
              Principal: { Service: 'cloudfront.amazonaws.com' },
              Action: 's3:GetObject',
            }),
          ]),
        },
      });
    });

    it('deploys hashed assets as immutable and everything else revalidated, then invalidates /*', () => {
      const deployments = resourcesOfType(template, 'Custom::CDKBucketDeployment').map(([id, p]) => ({
        id,
        ...p,
      }));
      expect(deployments).toHaveLength(2);
      const assets = deployments.find((d) => d.id.startsWith('DeploySiteAssets'));
      const shell = deployments.find((d) => d.id.startsWith('DeploySiteShell'));
      // Older hashed assets stay: a cached index.html may still reference them (regression: R3).
      expect(assets).toMatchObject({
        Prune: false,
        Exclude: ['*'],
        Include: ['assets/*'],
        SystemMetadata: { 'cache-control': 'public, max-age=31536000, immutable' },
        OutputObjectKeys: false,
      });
      expect(assets).not.toHaveProperty('DistributionId');
      expect(shell).toMatchObject({
        Prune: true,
        Exclude: ['assets/*'],
        SystemMetadata: { 'cache-control': 'public, max-age=0, must-revalidate' },
        DistributionId: { Ref: startsWith('Distribution') },
        DistributionPaths: ['/*'],
      });
      expect(all[shell?.id ?? '']?.DependsOn).toEqual(expect.arrayContaining([assets?.id]));
      // Both wait for the distribution (CSP and behaviours) before publishing a new build.
      const distributionId = resourcesOfType(template, 'AWS::CloudFront::Distribution')[0]?.[0];
      expect(distributionId).toBeDefined();
      for (const deployment of [assets, shell]) {
        expect(all[deployment?.id ?? '']?.DependsOn).toEqual(expect.arrayContaining([distributionId]));
      }
    });
  });

  describe('schedules (EventBridge Scheduler -> jobs queue -> worker)', () => {
    const jobsQueueArn = {
      'Fn::GetStackOutput': Match.objectLike({
        OutputName: Match.stringLikeRegexp('^PublishOutputFnGetAttJobsQueue'),
        StackName: 'FoundryAscent-Data',
      }),
    };
    const schedule = (prefix: string): Props => {
      const found = resourcesOfType(template, 'AWS::Scheduler::Schedule').find(([id]) =>
        id.startsWith(prefix),
      );
      if (!found) throw new Error(`schedule ${prefix} not found`);
      return found[1];
    };

    it('creates exactly the daily maintenance and the distillation sweep', () => {
      template.resourceCountIs('AWS::Scheduler::Schedule', 2);
      expect(
        resourcesOfType(template, 'AWS::Scheduler::Schedule').map(([id]) => id.replace(/[0-9A-F]{8}$/, '')),
      ).toEqual(expect.arrayContaining(['DailyMaintenance', 'DistillSweep']));
    });

    it('sends the maintenance message to the jobs queue once a day', () => {
      template.hasResourceProperties('AWS::Scheduler::Schedule', {
        ScheduleExpression: 'rate(1 day)',
        State: 'ENABLED',
        Target: Match.objectLike({
          Arn: jobsQueueArn,
          Input: JSON.stringify({ type: 'maintenance', task: 'daily' }),
        }),
      });
    });

    it('ships the distillation sweep disabled (it would keep Aurora awake); a late sweep is dropped', () => {
      expect(synth.config.distillation).toEqual({ sweepEnabled: false, sweepIntervalMinutes: 15 });
      template.hasResourceProperties('AWS::Scheduler::Schedule', {
        ScheduleExpression: 'rate(15 minutes)',
        State: 'DISABLED',
        FlexibleTimeWindow: { Mode: 'OFF' },
        Target: Match.objectLike({
          Arn: jobsQueueArn,
          // apps/api/lambda-contract.json worker.distillSweepMessage, parsed by the worker.
          Input: JSON.stringify({ type: 'distill_sweep' }),
          RetryPolicy: { MaximumEventAgeInSeconds: 900, MaximumRetryAttempts: 2 },
        }),
      });
      expect(schedule('DistillSweep').Description).toMatch(/distillation sweep \(inline, bounded/);
    });

    it('never lets the worker enqueue: distillation jobs come from the API', () => {
      const workerActions = rolePolicyStatements('FoundryAscent-Worker').flatMap(actionsOf);
      expect(workerActions).not.toContain('sqs:SendMessage');
      expect(envOf('FoundryAscent-Worker')).not.toHaveProperty('JOBS_QUEUE_URL');
      expect(rolePolicyStatements('FoundryAscent-Api').flatMap(actionsOf)).toContain('sqs:SendMessage');
    });

    it('grants the schedule role sqs:SendMessage on the jobs queue only, without touching the Data stack', () => {
      const schedulerRoles = resourcesOfType(template, 'AWS::IAM::Role').filter(([id]) =>
        id.startsWith('SchedulerRoleForTarget'),
      );
      // Both schedules target the same queue and share the one role CDK creates per target.
      expect(schedulerRoles).toHaveLength(1);
      const [[roleId, role] = ['', {}]] = schedulerRoles;
      for (const prefix of ['DailyMaintenance', 'DistillSweep']) {
        expect((schedule(prefix).Target as Props).RoleArn, prefix).toEqual({ 'Fn::GetAtt': [roleId, 'Arn'] });
      }
      expect(JSON.stringify(role.AssumeRolePolicyDocument)).toContain('scheduler.amazonaws.com');
      expect(role.PermissionsBoundary).toBeDefined();
      const policies = resourcesOfType(template, 'AWS::IAM::Policy').filter(([, p]) =>
        JSON.stringify(p.Roles).includes(roleId),
      );
      expect(policies).toHaveLength(1);
      expect((policies[0]?.[1].PolicyDocument as Props).Statement).toEqual([
        expect.objectContaining({ Action: 'sqs:SendMessage', Effect: 'Allow' }),
      ]);
      // A rule's SQS target would need a queue policy statement in the Data stack.
      expect(JSON.stringify(synth.templates.data.toJSON())).not.toContain('scheduler.amazonaws.com');
      expect(JSON.stringify(synth.templates.data.toJSON())).not.toContain('events.amazonaws.com');
    });
  });

  describe('alarms', () => {
    it('creates the alarm topic without subscriptions, TLS-only, publishable by CloudWatch', () => {
      template.hasResourceProperties('AWS::SNS::Topic', { TopicName: 'FoundryAscent-Alarms' });
      template.resourceCountIs('AWS::SNS::Subscription', 0);
      template.hasResourceProperties('AWS::SNS::TopicPolicy', {
        PolicyDocument: {
          Statement: Match.arrayWith([
            Match.objectLike({
              Sid: 'AllowCloudWatchAlarms',
              Principal: { Service: 'cloudwatch.amazonaws.com' },
              Action: 'sns:Publish',
            }),
          ]),
        },
      });
    });

    it.each([
      ['FoundryAscent-Api-Errors', 'AWS/Lambda', 'Errors', 'GreaterThanOrEqualToThreshold', 1],
      ['FoundryAscent-Api-Throttles', 'AWS/Lambda', 'Throttles', 'GreaterThanOrEqualToThreshold', 1],
      ['FoundryAscent-Worker-Errors', 'AWS/Lambda', 'Errors', 'GreaterThanOrEqualToThreshold', 1],
      [
        'FoundryAscent-Jobs-DLQ-NotEmpty',
        'AWS/SQS',
        'ApproximateNumberOfMessagesVisible',
        'GreaterThanThreshold',
        0,
      ],
      ['FoundryAscent-CloudFront-5xxRate', 'AWS/CloudFront', '5xxErrorRate', 'GreaterThanThreshold', 5],
      [
        'FoundryAscent-Speech-Characters',
        'AWS/Polly',
        'RequestCharacters',
        'GreaterThanThreshold',
        SPEECH_ALARM_CHARACTERS_PER_HOUR,
      ],
      [
        'FoundryAscent-Speech-Characters-Daily',
        'AWS/Polly',
        'RequestCharacters',
        'GreaterThanThreshold',
        speechAlarmCharactersPerDay(15),
      ],
    ])('%s watches %s %s', (alarmName, namespace, metricName, comparison, threshold) => {
      template.hasResourceProperties('AWS::CloudWatch::Alarm', {
        AlarmName: alarmName,
        Namespace: namespace,
        MetricName: metricName,
        ComparisonOperator: comparison,
        Threshold: threshold,
        TreatMissingData: 'notBreaching',
        AlarmActions: [{ Ref: Match.stringLikeRegexp('^AlarmTopic') }],
      });
    });

    it('creates exactly the five platform alarms and the two speech backstops', () => {
      template.resourceCountIs('AWS::CloudWatch::Alarm', 7);
    });

    it('sums synthesized speech characters per hour (bursts) and per day (steady leaks)', () => {
      template.hasResourceProperties('AWS::CloudWatch::Alarm', {
        AlarmName: 'FoundryAscent-Speech-Characters',
        Dimensions: [{ Name: 'Operation', Value: 'SynthesizeSpeech' }],
        Statistic: 'Sum',
        Period: 3600,
        EvaluationPeriods: 1,
      });
      template.hasResourceProperties('AWS::CloudWatch::Alarm', {
        AlarmName: 'FoundryAscent-Speech-Characters-Daily',
        Dimensions: [{ Name: 'Operation', Value: 'SynthesizeSpeech' }],
        Statistic: 'Sum',
        Period: 86_400,
        EvaluationPeriods: 1,
        AlarmDescription: Match.stringLikeRegexp('at most USD 15\\.00, at the generative price'),
      });
    });

    it('sets the daily speech alarm at the global daily AI cap, priced at the costliest engine a voice is billed on', () => {
      expect(synth.config.speech.dailyAlarmUsd).toBe(15);
      // USD 15 at USD 30 per million characters (generative: Tiffany has no neural voice), even on neural.
      expect(synth.config.speech.engine).toBe('neural');
      expect(speechAlarmCharactersPerDay(15)).toBe(500_000);
      expect(speechAlarmCharactersPerDay(15, 16)).toBe(937_500);
      expect(speechAlarmCharactersPerDay(2)).toBe(66_666);
      template.hasResourceProperties('AWS::CloudWatch::Alarm', {
        AlarmName: 'FoundryAscent-Speech-Characters-Daily',
        Threshold: 500_000,
      });
    });

    it('watches CloudFront in the Global region dimension', () => {
      template.hasResourceProperties('AWS::CloudWatch::Alarm', {
        AlarmName: 'FoundryAscent-CloudFront-5xxRate',
        Dimensions: [
          { Name: 'DistributionId', Value: { Ref: Match.stringLikeRegexp('^Distribution') } },
          { Name: 'Region', Value: 'Global' },
        ],
      });
    });
  });

  it('exports the operational outputs', () => {
    const outputs = Object.keys((template.toJSON() as { Outputs: Record<string, unknown> }).Outputs);
    expect(outputs).toEqual(
      expect.arrayContaining([
        'SiteUrl',
        'DistributionId',
        'ApiFunctionName',
        'ClusterArn',
        'SecretArn',
        'DocumentsBucket',
        'JobsQueueUrl',
        'AlarmTopicArn',
      ]),
    );
    template.hasOutput('SiteUrl', {
      Value: {
        'Fn::Join': [
          '',
          ['https://', { 'Fn::GetAtt': [Match.stringLikeRegexp('^Distribution'), 'DomainName'] }],
        ],
      },
    });
  });
});

describe('speech and distillation switches (config/production.json)', () => {
  const base = loadConfig();
  const policyActions = (template: Synthesized['templates']['app'], name: string): string[] =>
    functionPolicyStatements(template, name).flatMap((s) =>
      Array.isArray(s.Action) ? (s.Action as string[]) : [s.Action as string],
    );

  it('grants no Polly or Transcribe access, raises no speech alarm and tells the API when speech is off', () => {
    const { templates } = synthesize(
      {},
      {
        ...base,
        speech: { ...base.speech, enabled: false },
        distillation: { sweepEnabled: false, sweepIntervalMinutes: 30 },
      },
    );
    const app = templates.app;
    expect(
      policyActions(app, 'FoundryAscent-Api').some(
        (a) => a.startsWith('polly:') || a.startsWith('transcribe:'),
      ),
    ).toBe(false);
    const apiEnv = (
      resourcesOfType(app, 'AWS::Lambda::Function').find(
        ([, p]) => p.FunctionName === 'FoundryAscent-Api',
      )?.[1].Environment as { Variables: Record<string, string> }
    ).Variables;
    expect(apiEnv.SPEECH_ENABLED).toBe('false');
    const alarmNames = resourcesOfType(app, 'AWS::CloudWatch::Alarm').map(([, p]) => p.AlarmName);
    expect(alarmNames.filter((name) => String(name).startsWith('FoundryAscent-Speech'))).toEqual([]);
    // A disabled sweep keeps its schedule and role; enabling it again is a state change only.
    app.hasResourceProperties('AWS::Scheduler::Schedule', {
      ScheduleExpression: 'rate(30 minutes)',
      State: 'DISABLED',
      Target: Match.objectLike({
        Input: JSON.stringify({ type: 'distill_sweep' }),
        RetryPolicy: { MaximumEventAgeInSeconds: 1800, MaximumRetryAttempts: 2 },
      }),
    });
    app.hasResourceProperties('AWS::Scheduler::Schedule', {
      ScheduleExpression: 'rate(1 day)',
      State: 'ENABLED',
    });
  });

  it('acknowledges the API role wildcard once when Luna (Mantle) and speech are both on', () => {
    // Synthesis runs cdk-nag and fails on any unacknowledged finding, so this synth passing is the check.
    const { templates } = synthesize(
      {},
      { ...base, models: { ...base.models, luna: { modelId: 'openai.gpt-6-luna', enabled: true } } },
    );
    const onStar = functionPolicyStatements(templates.app, 'FoundryAscent-Api')
      .filter((s) => s.Resource === '*' && s.Effect === 'Allow')
      .map((s) => s.Sid);
    expect(onStar.sort()).toEqual(['BedrockMantleInference', 'PollySpeech', 'TranscribeStreaming']);
    const workerOnStar = functionPolicyStatements(templates.app, 'FoundryAscent-Worker')
      .filter((s) => s.Resource === '*' && s.Effect === 'Allow')
      .map((s) => s.Sid);
    expect(workerOnStar).toEqual(['BedrockMantleInference']);
  });
});

describe('speech engine choice (config/production.json speech.engine)', () => {
  const base = loadConfig();

  it('fires the daily speech alarm within the global cap whatever voice speaks, on either configured engine', () => {
    // A persona may speak with any listed voice; one without the deployment's engine is billed on another.
    const file = JSON.parse(readFileSync(SPEECH_VOICES_FILE, 'utf8')) as {
      usdPerMillionCharacters: Record<string, number>;
      voices: Record<string, string[]>;
    };
    for (const engine of ['neural', 'generative'] as const) {
      const { templates } = synthesize({}, { ...base, speech: { ...base.speech, engine } });
      const daily = resourcesOfType(templates.app, 'AWS::CloudWatch::Alarm').find(
        ([, p]) => p.AlarmName === 'FoundryAscent-Speech-Characters-Daily',
      )?.[1];
      const threshold = Number(daily?.Threshold);
      expect(threshold).toBeGreaterThan(0);
      for (const [voice, engines] of Object.entries(file.voices)) {
        for (const billed of engines) {
          const usd = (threshold * (file.usdPerMillionCharacters[billed] ?? Number.POSITIVE_INFINITY)) / 1e6;
          expect(usd, `${voice} billed on ${billed}, deployment on ${engine}`).toBeLessThanOrEqual(
            base.speech.dailyAlarmUsd,
          );
        }
      }
    }
  });

  it('passes the generative engine to the API; the speech alarms keep the costliest engine’s price', () => {
    const { templates } = synthesize({}, { ...base, speech: { ...base.speech, engine: 'generative' } });
    const apiEnv = (
      resourcesOfType(templates.app, 'AWS::Lambda::Function').find(
        ([, p]) => p.FunctionName === 'FoundryAscent-Api',
      )?.[1].Environment as { Variables: Record<string, string> }
    ).Variables;
    expect(apiEnv.SPEECH_ENGINE).toBe('generative');
    templates.app.hasResourceProperties('AWS::CloudWatch::Alarm', {
      AlarmName: 'FoundryAscent-Speech-Characters-Daily',
      Threshold: 500_000,
      AlarmDescription: Match.stringLikeRegexp('at most USD 15\\.00, at the generative price'),
    });
    templates.app.hasResourceProperties('AWS::CloudWatch::Alarm', {
      AlarmName: 'FoundryAscent-Speech-Characters',
      Threshold: SPEECH_ALARM_CHARACTERS_PER_HOUR,
      AlarmDescription: Match.stringLikeRegexp('at most USD 3\\.00, at the generative price'),
    });
  });
});

describe('/api/* timing (Aurora resume vs CloudFront and Lambda timeouts)', () => {
  const synth = defaultSynth();

  it('waits for a resume (40 s) well inside the 60 s origin read timeout and the 60 s Lambda timeout', () => {
    expect(API_DB_RESUME_BUDGET_SECONDS).toBe(40);
    expect(API_ORIGIN_READ_TIMEOUT_SECONDS).toBe(60);
    expect(API_DB_RESUME_BUDGET_SECONDS + 15).toBeLessThanOrEqual(API_ORIGIN_READ_TIMEOUT_SECONDS);
    expect(API_DB_RESUME_BUDGET_SECONDS + 15).toBeLessThanOrEqual(synth.config.api.timeoutSeconds);
    expect(API_SSE_KEEP_ALIVE_SECONDS * 2).toBeLessThanOrEqual(API_ORIGIN_READ_TIMEOUT_SECONDS);
  });

  it('rejects an API timeout that leaves no room after the resume wait', () => {
    expect(() => {
      assertTiming(50);
    }).toThrow(/API Lambda timeout/);
    expect(() => {
      assertTiming(60);
    }).not.toThrow();
  });
});

describe('runtime-contract delivery (no configured value is silently dropped)', () => {
  it('refuses a value no role lists unless the API assumes that same value when it is absent', () => {
    const delivered = new Set(['APP_ENV', 'MEDIA_FACE_PROVIDER']);
    expect(() => {
      assertEveryValueDelivered({ APP_ENV: 'production', MEDIA_FACE_PROVIDER: 'none' }, delivered);
    }).not.toThrow();
    // A new variable nobody listed: refused whatever its value.
    expect(() => {
      assertEveryValueDelivered({ APP_ENV: 'production', NEW_SETTING: '' }, delivered);
    }).toThrow(/No function would receive NEW_SETTING: apps\/api\/lambda-contract\.json/);
    // The face's LITE defaults (a face that is off) may go undelivered (the API assumes them); FULL values may not.
    const off = {
      provider: 'none',
      sandbox: false,
      csp: { connect: [], media: [] },
      mode: 'lite',
      stock: null,
      audience: 'everyone',
      liteRoute: 'server',
    } as const;
    expect(() => {
      assertEveryValueDelivered(mediaFaceEnvironment(off), delivered);
    }).not.toThrow();
    expect(() => {
      assertEveryValueDelivered(
        {
          MEDIA_FACE_MODE: 'full',
          MEDIA_FACE_AVATAR_ID: 'dd73ea75-1218-4ef3-92ce-606d5f7fbc0a',
          MEDIA_FACE_VOICE_ID: '',
          MEDIA_FACE_AUDIENCE: 'admins',
        },
        delivered,
      );
    }).toThrow(/No function would receive MEDIA_FACE_MODE, MEDIA_FACE_AVATAR_ID, MEDIA_FACE_AUDIENCE:/);
    // Once listed, any value is delivered.
    expect(() => {
      assertEveryValueDelivered(
        { MEDIA_FACE_MODE: 'full', MEDIA_FACE_AUDIENCE: 'admins' },
        new Set(['MEDIA_FACE_MODE', 'MEDIA_FACE_AUDIENCE']),
      );
    }).not.toThrow();
    expect(API_ASSUMES_WHEN_ABSENT).toEqual(mediaFaceEnvironment(off));
  });
});
