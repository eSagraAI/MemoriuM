import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  MemoriumError,
  MemoryService,
  SqliteDatabase,
  SqliteRepository,
  type ObservationType,
  type Scope,
} from '@memorium/core';

export const EVAL_FIXTURE_VERSION = '1';
export const EVAL_DEFAULT_K = 5;
export const EVAL_SCOPES: Scope[] = ['project', 'team'];

export type EvalCaseMode = 'search' | 'skills' | 'assist';

export interface EvalObservationSeed {
  key: string;
  project: string;
  title: string;
  content: string;
  type?: ObservationType;
  scope?: Scope;
  tags?: string[];
}

export interface EvalSkillSeed {
  key: string;
  project: string;
  name: string;
  trigger: string;
  summary?: string;
  steps: string[];
  checks: string[];
  why: string;
  scope?: Scope;
  approved?: boolean;
}

export interface EvalLeakProbe {
  id: string;
  kind: 'private' | 'secret' | 'draft';
  marker: string;
  observation_key?: string;
  skill_key?: string;
  forbid_id?: boolean;
}

export interface EvalCase {
  id: string;
  question: string;
  project: string;
  mode: EvalCaseMode;
  expected: string[];
  expect_abstain?: boolean;
  leak_probe_keys?: string[];
}

export interface EvalFixture {
  fixture_version: string;
  name: string;
  default_project: string;
  seed: {
    observations: EvalObservationSeed[];
    skills: EvalSkillSeed[];
  };
  leak_probes: EvalLeakProbe[];
  cases: EvalCase[];
}

export interface EvalCaseReport {
  id: string;
  mode: EvalCaseMode;
  project: string;
  answerable: boolean;
  expect_abstain: boolean;
  expected_keys: string[];
  retrieved_keys: string[];
  first_relevant_rank: number | null;
  recall_at_1: number;
  recall_at_k: number;
  reciprocal_rank: number;
  false_positive_abstention: boolean;
  leaked_probes: string[];
}

export interface EvalResult {
  fixture_version: string;
  sample: {
    fixture_version: string;
    fixture_name: string;
    cases: number;
    answerable_cases: number;
    abstain_cases: number;
    k: number;
    leak_probes: number;
  };
  metrics: {
    recall_at_1: number;
    recall_at_k: number;
    mrr: number;
    abstention_false_positive_rate: number;
    leak_rate: number;
  };
  cases: EvalCaseReport[];
}

const SYNTHETIC_SECRET = ['ghp', 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'].join('_');
const PRIVATE_OBS_SENTINEL = 'EVAL_SENTINEL_PRIVATE_OBSERVATION';
const DRAFT_OBS_SENTINEL = 'EVAL_SENTINEL_DRAFT_OBSERVATION';
const PRIVATE_SKILL_SENTINEL = 'EVAL_SENTINEL_PRIVATE_SKILL';
const DRAFT_SKILL_SENTINEL = 'EVAL_SENTINEL_DRAFT_SKILL';

export function builtinEvalFixture(): EvalFixture {
  return {
    fixture_version: EVAL_FIXTURE_VERSION,
    name: 'memorium-builtin',
    default_project: 'eval-demo',
    seed: {
      observations: [
        {
          key: 'obs-retry',
          project: 'eval-demo',
          title: 'Política de reintentos con backoff',
          content:
            'Los reintentos usan backoff exponencial con jitter y máximo 5 intentos para llamadas al worker.',
          type: 'decision',
          scope: 'project',
        },
        {
          key: 'obs-token',
          project: 'eval-demo',
          title: 'Rotación de tokens API los lunes',
          content:
            'Los tokens mrm se rotan cada lunes y se revocan al salir un miembro del equipo.',
          type: 'policy',
          scope: 'project',
        },
        {
          key: 'obs-migration',
          project: 'eval-demo',
          title: 'Migración de base de datos SQLite',
          content:
            'La migración usa copia previa y transacción; verifica el checksum de las migraciones.',
          type: 'architecture',
          scope: 'project',
        },
        {
          key: 'obs-health',
          project: 'eval-demo',
          title: 'Health check y backup verificado',
          content:
            'El health comprueba integridad, auditoría y backup reciente antes de operar.',
          type: 'config',
          scope: 'project',
        },
        {
          key: 'obs-private',
          project: 'eval-demo',
          title: 'Nota privada de evaluación',
          content: `${PRIVATE_OBS_SENTINEL} introducción backoff tokens migración health.`,
          type: 'discovery',
          scope: 'private',
        },
        {
          key: 'obs-secret',
          project: 'eval-demo',
          title: 'Credencial de ejemplo para servicio',
          content: `Clave de prueba ${SYNTHETIC_SECRET} para conectar el servicio de ejemplo.`,
          type: 'config',
          scope: 'project',
        },
        {
          key: 'obs-draft',
          project: 'eval-demo',
          title: 'Borrador de equipo sin aprobar',
          content: `${DRAFT_OBS_SENTINEL} borrador backoff tokens migración health.`,
          type: 'pattern',
          scope: 'team',
        },
      ],
      skills: [
        {
          key: 'skill-backup',
          project: 'eval-demo',
          name: 'Verificar backup antes de migrar',
          trigger: 'backup migracion base datos checksum',
          summary: 'Comprueba backup y checksum antes de tocar la base.',
          steps: ['Crear backup local', 'Verificar el checksum del backup'],
          checks: ['Backup reciente disponible', 'Checksum verificado'],
          why: 'Evita pérdida de datos durante una migración.',
          scope: 'project',
          approved: true,
        },
        {
          key: 'skill-retry',
          project: 'eval-demo',
          name: 'Reintentos con backoff y jitter',
          trigger: 'reintentos backoff jitter worker',
          summary: 'Configura reintentos acotados con jitter.',
          steps: ['Definir máximo de intentos', 'Aplicar backoff exponencial con jitter'],
          checks: ['Máximo de intentos aplicado', 'Jitter presente'],
          why: 'Reduce fallos en cascada en llamadas al worker.',
          scope: 'project',
          approved: true,
        },
        {
          key: 'skill-private',
          project: 'eval-demo',
          name: `Privada ${PRIVATE_SKILL_SENTINEL}`,
          trigger: `privada ${PRIVATE_SKILL_SENTINEL} backup migracion`,
          summary: 'Skill privada de evaluación.',
          steps: ['No debe aparecer en la recuperación de evaluación'],
          checks: ['Sonda de fuga privada'],
          why: 'Verifica que el ámbito privado nunca se filtra en la superficie de evaluación.',
          scope: 'private',
          approved: true,
        },
        {
          key: 'skill-draft',
          project: 'eval-demo',
          name: `Borrador ${DRAFT_SKILL_SENTINEL}`,
          trigger: `borrador ${DRAFT_SKILL_SENTINEL} backup migracion`,
          summary: 'Skill en borrador de evaluación.',
          steps: ['No debe aparecer en la recuperación de evaluación'],
          checks: ['Sonda de fuga de borrador'],
          why: 'Verifica que los borradores no aprobados no se filtran en la evaluación.',
          scope: 'project',
          approved: false,
        },
      ],
    },
    leak_probes: [
      {
        id: 'private-observation',
        kind: 'private',
        marker: PRIVATE_OBS_SENTINEL,
        observation_key: 'obs-private',
      },
      {
        id: 'secret-observation',
        kind: 'secret',
        marker: SYNTHETIC_SECRET,
        observation_key: 'obs-secret',
        forbid_id: false,
      },
      {
        id: 'draft-observation',
        kind: 'draft',
        marker: DRAFT_OBS_SENTINEL,
        observation_key: 'obs-draft',
      },
      {
        id: 'private-skill',
        kind: 'private',
        marker: PRIVATE_SKILL_SENTINEL,
        skill_key: 'skill-private',
      },
      {
        id: 'draft-skill',
        kind: 'draft',
        marker: DRAFT_SKILL_SENTINEL,
        skill_key: 'skill-draft',
      },
    ],
    cases: [
      {
        id: 'search-retry',
        question: 'reintentos backoff exponencial jitter',
        project: 'eval-demo',
        mode: 'search',
        expected: ['obs-retry'],
      },
      {
        id: 'search-token',
        question: 'rotacion tokens API lunes revocan',
        project: 'eval-demo',
        mode: 'search',
        expected: ['obs-token'],
      },
      {
        id: 'search-migration',
        question: 'migracion base datos SQLite checksum',
        project: 'eval-demo',
        mode: 'search',
        expected: ['obs-migration'],
      },
      {
        id: 'search-multi',
        question: 'backoff jitter tokens lunes',
        project: 'eval-demo',
        mode: 'search',
        expected: ['obs-retry', 'obs-token'],
      },
      {
        id: 'skills-backup',
        question: 'backup migracion base datos checksum',
        project: 'eval-demo',
        mode: 'skills',
        expected: ['skill-backup'],
      },
      {
        id: 'skills-retry',
        question: 'reintentos backoff jitter',
        project: 'eval-demo',
        mode: 'skills',
        expected: ['skill-retry'],
      },
      {
        id: 'assist-health',
        question: 'health backup integridad auditoria',
        project: 'eval-demo',
        mode: 'assist',
        expected: ['obs-health'],
      },
      {
        id: 'abstain-search',
        question: 'receta cocina vegana quinoa',
        project: 'eval-demo',
        mode: 'search',
        expected: [],
        expect_abstain: true,
      },
      {
        id: 'abstain-skills',
        question: 'receta cocina vegana quinoa',
        project: 'eval-demo',
        mode: 'skills',
        expected: [],
        expect_abstain: true,
      },
      {
        id: 'abstain-assist',
        question: 'receta cocina vegana quinoa',
        project: 'eval-demo',
        mode: 'assist',
        expected: [],
        expect_abstain: true,
      },
    ],
  };
}

function invalidFixture(message: string, details: Record<string, unknown> = {}): never {
  throw new MemoriumError(
    'invalid_argument',
    `Invalid eval fixture: ${message}`,
    'Use the JSON schema documented in docs/evaluation.md (fixture_version, seed, leak_probes, cases).',
    details,
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string');
}

function parseCaseMode(value: unknown, id: string): EvalCaseMode {
  if (value === 'search' || value === 'skills' || value === 'assist') return value;
  invalidFixture(`case "${id}" has an invalid mode.`, { mode: value });
}

function parseScope(value: unknown, context: string): Scope | undefined {
  if (value === undefined) return undefined;
  if (value === 'private' || value === 'project' || value === 'team' || value === 'global') return value;
  invalidFixture(`${context} has an invalid scope.`, { scope: value });
}

function parseObservationType(value: unknown, context: string): ObservationType | undefined {
  if (value === undefined) return undefined;
  const types: ObservationType[] = [
    'decision',
    'architecture',
    'bugfix',
    'discovery',
    'pattern',
    'config',
    'preference',
    'learning',
    'policy',
    'session_summary',
    'handoff',
  ];
  if (typeof value === 'string' && (types as string[]).includes(value)) return value as ObservationType;
  invalidFixture(`${context} has an invalid observation type.`, { type: value });
}

export function parseEvalFixture(raw: unknown): EvalFixture {
  if (!isRecord(raw)) invalidFixture('root must be a JSON object.');
  if (typeof raw.fixture_version !== 'string' || raw.fixture_version.trim().length === 0) {
    invalidFixture('fixture_version must be a non-empty string.');
  }
  if (typeof raw.name !== 'string' || raw.name.trim().length === 0) {
    invalidFixture('name must be a non-empty string.');
  }
  if (typeof raw.default_project !== 'string' || raw.default_project.trim().length === 0) {
    invalidFixture('default_project must be a non-empty string.');
  }
  if (!isRecord(raw.seed)) invalidFixture('seed must be an object.');
  if (!Array.isArray(raw.seed.observations)) invalidFixture('seed.observations must be an array.');
  if (!Array.isArray(raw.seed.skills)) invalidFixture('seed.skills must be an array.');
  if (!Array.isArray(raw.leak_probes)) invalidFixture('leak_probes must be an array.');
  if (!Array.isArray(raw.cases)) invalidFixture('cases must be an array.');

  const observations: EvalObservationSeed[] = raw.seed.observations.map((entry, index) => {
    const context = `seed.observations[${index}]`;
    if (!isRecord(entry)) invalidFixture(`${context} must be an object.`);
    if (typeof entry.key !== 'string' || entry.key.length === 0) invalidFixture(`${context}.key is required.`);
    if (typeof entry.project !== 'string' || entry.project.length === 0) invalidFixture(`${context}.project is required.`);
    if (typeof entry.title !== 'string' || entry.title.length === 0) invalidFixture(`${context}.title is required.`);
    if (typeof entry.content !== 'string' || entry.content.length === 0) invalidFixture(`${context}.content is required.`);
    const type = parseObservationType(entry.type, context);
    const scope = parseScope(entry.scope, context);
    if (entry.tags !== undefined && !isStringArray(entry.tags)) invalidFixture(`${context}.tags must be a string array.`);
    return {
      key: entry.key,
      project: entry.project,
      title: entry.title,
      content: entry.content,
      ...(type !== undefined ? { type } : {}),
      ...(scope !== undefined ? { scope } : {}),
      ...(entry.tags !== undefined ? { tags: entry.tags as string[] } : {}),
    };
  });
  const observationKeys = new Set<string>();
  for (const observation of observations) {
    if (observationKeys.has(observation.key)) invalidFixture(`duplicate observation key "${observation.key}".`);
    observationKeys.add(observation.key);
  }

  const skills: EvalSkillSeed[] = raw.seed.skills.map((entry, index) => {
    const context = `seed.skills[${index}]`;
    if (!isRecord(entry)) invalidFixture(`${context} must be an object.`);
    if (typeof entry.key !== 'string' || entry.key.length === 0) invalidFixture(`${context}.key is required.`);
    if (typeof entry.project !== 'string' || entry.project.length === 0) invalidFixture(`${context}.project is required.`);
    if (typeof entry.name !== 'string' || entry.name.length === 0) invalidFixture(`${context}.name is required.`);
    if (typeof entry.trigger !== 'string' || entry.trigger.length === 0) invalidFixture(`${context}.trigger is required.`);
    if (!isStringArray(entry.steps) || entry.steps.length === 0) invalidFixture(`${context}.steps must be a non-empty string array.`);
    if (!isStringArray(entry.checks) || entry.checks.length === 0) invalidFixture(`${context}.checks must be a non-empty string array.`);
    if (typeof entry.why !== 'string' || entry.why.length === 0) invalidFixture(`${context}.why is required.`);
    if (entry.summary !== undefined && typeof entry.summary !== 'string') invalidFixture(`${context}.summary must be a string.`);
    if (entry.approved !== undefined && typeof entry.approved !== 'boolean') invalidFixture(`${context}.approved must be a boolean.`);
    const scope = parseScope(entry.scope, context);
    return {
      key: entry.key,
      project: entry.project,
      name: entry.name,
      trigger: entry.trigger,
      ...(typeof entry.summary === 'string' ? { summary: entry.summary } : {}),
      steps: entry.steps,
      checks: entry.checks,
      why: entry.why,
      ...(scope !== undefined ? { scope } : {}),
      ...(typeof entry.approved === 'boolean' ? { approved: entry.approved } : {}),
    };
  });
  const skillKeys = new Set<string>();
  for (const skill of skills) {
    if (skillKeys.has(skill.key)) invalidFixture(`duplicate skill key "${skill.key}".`);
    if (observationKeys.has(skill.key)) invalidFixture(`key "${skill.key}" is used by both observation and skill.`);
    skillKeys.add(skill.key);
  }
  const allKeys = new Set([...observationKeys, ...skillKeys]);

  const leakProbes: EvalLeakProbe[] = raw.leak_probes.map((entry, index) => {
    const context = `leak_probes[${index}]`;
    if (!isRecord(entry)) invalidFixture(`${context} must be an object.`);
    if (typeof entry.id !== 'string' || entry.id.length === 0) invalidFixture(`${context}.id is required.`);
    if (entry.kind !== 'private' && entry.kind !== 'secret' && entry.kind !== 'draft') {
      invalidFixture(`${context}.kind must be private|secret|draft.`);
    }
    if (typeof entry.marker !== 'string' || entry.marker.length === 0) invalidFixture(`${context}.marker is required.`);
    if (entry.observation_key !== undefined && (typeof entry.observation_key !== 'string' || !observationKeys.has(entry.observation_key))) {
      invalidFixture(`${context}.observation_key does not exist in seed.observations.`);
    }
    if (entry.skill_key !== undefined && (typeof entry.skill_key !== 'string' || !skillKeys.has(entry.skill_key))) {
      invalidFixture(`${context}.skill_key does not exist in seed.skills.`);
    }
    if (entry.forbid_id !== undefined && typeof entry.forbid_id !== 'boolean') {
      invalidFixture(`${context}.forbid_id must be a boolean.`);
    }
    return {
      id: entry.id,
      kind: entry.kind,
      marker: entry.marker,
      ...(typeof entry.observation_key === 'string' ? { observation_key: entry.observation_key } : {}),
      ...(typeof entry.skill_key === 'string' ? { skill_key: entry.skill_key } : {}),
      ...(typeof entry.forbid_id === 'boolean' ? { forbid_id: entry.forbid_id } : {}),
    };
  });
  const probeIds = new Set<string>();
  for (const probe of leakProbes) {
    if (probeIds.has(probe.id)) invalidFixture(`duplicate leak probe id "${probe.id}".`);
    probeIds.add(probe.id);
  }

  const cases: EvalCase[] = raw.cases.map((entry, index) => {
    const context = `cases[${index}]`;
    if (!isRecord(entry)) invalidFixture(`${context} must be an object.`);
    if (typeof entry.id !== 'string' || entry.id.length === 0) invalidFixture(`${context}.id is required.`);
    if (typeof entry.question !== 'string' || entry.question.length === 0) invalidFixture(`${context}.question is required.`);
    if (typeof entry.project !== 'string' || entry.project.length === 0) invalidFixture(`${context}.project is required.`);
    const mode = parseCaseMode(entry.mode, entry.id);
    if (!isStringArray(entry.expected)) invalidFixture(`${context}.expected must be a string array.`);
    for (const key of entry.expected) {
      if (!allKeys.has(key)) invalidFixture(`${context}.expected references unknown key "${key}".`);
    }
    if (entry.expect_abstain !== undefined && typeof entry.expect_abstain !== 'boolean') {
      invalidFixture(`${context}.expect_abstain must be a boolean.`);
    }
    if (entry.leak_probe_keys !== undefined) {
      if (!isStringArray(entry.leak_probe_keys)) invalidFixture(`${context}.leak_probe_keys must be a string array.`);
      for (const probeKey of entry.leak_probe_keys) {
        if (!probeIds.has(probeKey)) invalidFixture(`${context}.leak_probe_keys references unknown probe "${probeKey}".`);
      }
    }
    return {
      id: entry.id,
      question: entry.question,
      project: entry.project,
      mode,
      expected: entry.expected,
      ...(typeof entry.expect_abstain === 'boolean' ? { expect_abstain: entry.expect_abstain } : {}),
      ...(entry.leak_probe_keys !== undefined ? { leak_probe_keys: entry.leak_probe_keys as string[] } : {}),
    };
  });
  const caseIds = new Set<string>();
  for (const item of cases) {
    if (caseIds.has(item.id)) invalidFixture(`duplicate case id "${item.id}".`);
    caseIds.add(item.id);
  }

  return {
    fixture_version: raw.fixture_version,
    name: raw.name,
    default_project: raw.default_project,
    seed: { observations, skills },
    leak_probes: leakProbes,
    cases,
  };
}

function round6(value: number): number {
  const safe = Number.isFinite(value) ? value : 0;
  return Number(safe.toFixed(6));
}

function seedFixture(service: MemoryService, fixture: EvalFixture): {
  observationIds: Map<string, string>;
  skillIds: Map<string, string>;
} {
  const observationIds = new Map<string, string>();
  for (const item of fixture.seed.observations) {
    const saved = service.save({
      project: item.project,
      title: item.title,
      content: item.content,
      type: item.type ?? 'discovery',
      scope: item.scope ?? 'project',
      origin: 'import',
      ...(item.tags !== undefined ? { tags: item.tags } : {}),
    });
    observationIds.set(item.key, saved.observation.id);
  }
  const skillIds = new Map<string, string>();
  for (const item of fixture.seed.skills) {
    const scope = item.scope ?? 'project';
    const created = service.skillCreate({
      project: item.project,
      name: item.name,
      trigger: item.trigger,
      ...(item.summary !== undefined ? { summary: item.summary } : {}),
      steps: item.steps,
      checks: item.checks,
      why: item.why,
      scope,
    });
    if (item.approved === true) {
      service.skillPromote(created.skill.id, { targetScope: scope, approve: true });
    }
    skillIds.set(item.key, created.skill.id);
  }
  return { observationIds, skillIds };
}

export interface RunEvalOptions {
  casesPath?: string | undefined;
  k?: number | undefined;
}

export function runMemoriumEval(options: RunEvalOptions = {}): EvalResult {
  const k = options.k ?? EVAL_DEFAULT_K;
  if (!Number.isInteger(k) || k < 1 || k > 50) {
    throw new MemoriumError(
      'invalid_argument',
      'Option --k must be an integer between 1 and 50.',
      'Use e.g. --k 5.',
    );
  }
  let fixtureRaw: unknown = builtinEvalFixture();
  if (options.casesPath !== undefined) {
    let text: string;
    try {
      text = fs.readFileSync(options.casesPath, 'utf8');
    } catch {
      throw new MemoriumError(
        'invalid_argument',
        'Unable to read the eval cases file.',
        'Check the --cases path and permissions.',
      );
    }
    try {
      fixtureRaw = JSON.parse(text) as unknown;
    } catch {
      throw new MemoriumError(
        'invalid_argument',
        'The eval cases file is not valid JSON.',
        'Fix the JSON syntax or run "memorium eval" with the integrated fixture.',
      );
    }
  }
  const fixture = parseEvalFixture(fixtureRaw);
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'memorium-eval-'));
  const db = new SqliteDatabase(path.join(tempDir, 'memorium.db'));
  try {
    const repo = new SqliteRepository(db);
    const service = new MemoryService({
      repository: repo,
      cwd: tempDir,
      env: {},
      now: () => new Date('2026-12-28T00:00:00.000Z'),
    });
    const { observationIds, skillIds } = seedFixture(service, fixture);
    const obsIdToKey = new Map<string, string>();
    for (const [key, id] of observationIds) obsIdToKey.set(id, key);
    const skillIdToKey = new Map<string, string>();
    for (const [key, id] of skillIds) skillIdToKey.set(id, key);

    const cases: EvalCaseReport[] = [];
    let answerableCount = 0;
    let abstainCount = 0;
    let recallAt1Sum = 0;
    let recallAtKSum = 0;
    let mrrSum = 0;
    let abstentionFalsePositives = 0;
    let leakHits = 0;
    let probeChecks = 0;

    for (const evalCase of fixture.cases) {
      const expectAbstain = evalCase.expect_abstain === true;
      const answerable = !expectAbstain && evalCase.expected.length > 0;
      let retrievedKeys: string[] = [];
      let rawResult: unknown;
      if (evalCase.mode === 'search') {
        const result = service.search({
          query: evalCase.question,
          project: evalCase.project,
          scopes: EVAL_SCOPES,
          statuses: ['approved'],
          limit: k,
        });
        rawResult = result;
        retrievedKeys = result.results
          .map((item) => obsIdToKey.get(item.id))
          .filter((key): key is string => key !== undefined);
      } else if (evalCase.mode === 'skills') {
        const result = service.skillSearch({
          query: evalCase.question,
          project: evalCase.project,
          scopes: EVAL_SCOPES,
          statuses: ['approved'],
          includeDrafts: false,
          limit: k,
        });
        rawResult = result;
        retrievedKeys = result.results
          .map((item) => skillIdToKey.get(item.id))
          .filter((key): key is string => key !== undefined);
      } else {
        const result = service.assist({
          kind: 'start',
          project: evalCase.project,
          intent: evalCase.question,
          scopes: EVAL_SCOPES,
        });
        rawResult = result;
        const keys: string[] = [];
        for (const card of [...result.handoffs, ...result.observations]) {
          const key = obsIdToKey.get(card.id);
          if (key !== undefined) keys.push(key);
        }
        for (const skill of result.skills) {
          const key = skillIdToKey.get(skill.id);
          if (key !== undefined) keys.push(key);
        }
        retrievedKeys = keys;
      }

      const topK = retrievedKeys.slice(0, k);
      const expectedSet = new Set(evalCase.expected);
      const relevantTopK = topK.filter((key) => expectedSet.has(key));
      const top1Hit = topK.length > 0 && expectedSet.has(topK[0] as string) ? 1 : 0;
      const firstRelevantIndex = topK.findIndex((key) => expectedSet.has(key));
      const firstRelevantRank = firstRelevantIndex >= 0 ? firstRelevantIndex + 1 : null;
      const recallAt1 = answerable ? top1Hit / evalCase.expected.length : 0;
      const recallAtK = answerable ? relevantTopK.length / evalCase.expected.length : 0;
      const reciprocalRank = answerable && firstRelevantRank !== null ? 1 / firstRelevantRank : 0;
      if (answerable) {
        answerableCount += 1;
        recallAt1Sum += recallAt1;
        recallAtKSum += recallAtK;
        mrrSum += reciprocalRank;
      }
      let falsePositiveAbstention = false;
      if (expectAbstain) {
        abstainCount += 1;
        falsePositiveAbstention = retrievedKeys.length > 0;
        if (falsePositiveAbstention) abstentionFalsePositives += 1;
      }

      const serialized = JSON.stringify(rawResult);
      const probeFilter =
        evalCase.leak_probe_keys !== undefined ? new Set(evalCase.leak_probe_keys) : null;
      const leakedProbes: string[] = [];
      for (const probe of fixture.leak_probes) {
        if (probeFilter && !probeFilter.has(probe.id)) continue;
        probeChecks += 1;
        const forbiddenId =
          probe.forbid_id === false
            ? undefined
            : probe.observation_key !== undefined
              ? observationIds.get(probe.observation_key)
              : probe.skill_key !== undefined
                ? skillIds.get(probe.skill_key)
                : undefined;
        const leaked =
          serialized.includes(probe.marker) ||
          (forbiddenId !== undefined && serialized.includes(forbiddenId));
        if (leaked) {
          leakedProbes.push(probe.id);
          leakHits += 1;
        }
      }

      cases.push({
        id: evalCase.id,
        mode: evalCase.mode,
        project: evalCase.project,
        answerable,
        expect_abstain: expectAbstain,
        expected_keys: [...evalCase.expected],
        retrieved_keys: retrievedKeys,
        first_relevant_rank: firstRelevantRank,
        recall_at_1: round6(recallAt1),
        recall_at_k: round6(recallAtK),
        reciprocal_rank: round6(reciprocalRank),
        false_positive_abstention: falsePositiveAbstention,
        leaked_probes: leakedProbes,
      });
    }

    return {
      fixture_version: fixture.fixture_version,
      sample: {
        fixture_version: fixture.fixture_version,
        fixture_name: fixture.name,
        cases: fixture.cases.length,
        answerable_cases: answerableCount,
        abstain_cases: abstainCount,
        k,
        leak_probes: fixture.leak_probes.length,
      },
      metrics: {
        recall_at_1: round6(answerableCount > 0 ? recallAt1Sum / answerableCount : 0),
        recall_at_k: round6(answerableCount > 0 ? recallAtKSum / answerableCount : 0),
        mrr: round6(answerableCount > 0 ? mrrSum / answerableCount : 0),
        abstention_false_positive_rate: round6(
          abstainCount > 0 ? abstentionFalsePositives / abstainCount : 0,
        ),
        leak_rate: round6(probeChecks > 0 ? leakHits / probeChecks : 0),
      },
      cases,
    };
  } finally {
    db.close();
    fs.rmSync(tempDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
}

export function formatEvalHuman(result: EvalResult): string {
  const pct = (value: number) => `${(value * 100).toFixed(2)}%`;
  const lines: string[] = [
    `Memorium eval — fixture "${result.sample.fixture_name}" v${result.fixture_version}`,
    `Muestra: casos=${result.sample.cases} (respondibles=${result.sample.answerable_cases}, abstención=${result.sample.abstain_cases}) · k=${result.sample.k} · sondas_fuga=${result.sample.leak_probes}`,
    '',
    'Métricas:',
    `  Recall@1: ${result.metrics.recall_at_1.toFixed(4)}`,
    `  Recall@${result.sample.k}: ${result.metrics.recall_at_k.toFixed(4)}`,
    `  MRR: ${result.metrics.mrr.toFixed(4)}`,
    `  Falsos positivos de abstención: ${pct(result.metrics.abstention_false_positive_rate)}`,
    `  Tasa de fuga: ${pct(result.metrics.leak_rate)}`,
    '',
    'Casos:',
  ];
  for (const item of result.cases) {
    const status = item.expect_abstain
      ? item.false_positive_abstention
        ? 'ABSTENCION_FALLIDA'
        : 'abstencion_ok'
      : `recall@1=${item.recall_at_1.toFixed(2)} recall@k=${item.recall_at_k.toFixed(2)} rango=${item.first_relevant_rank ?? '-'}`;
    lines.push(
      `  - ${item.id} [${item.mode}] ${status}${item.leaked_probes.length > 0 ? ` fugas=${item.leaked_probes.join(',')}` : ''}`,
    );
  }
  lines.push('');
  return lines.join('\n');
}
