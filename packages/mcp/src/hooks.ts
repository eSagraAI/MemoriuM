import fs from 'node:fs';
import { z } from 'zod';
import {
  AGENT_PROTOCOL_TEXT,
} from './protocol.js';
import { errorEnvelope, scrubSensitiveText } from './envelope.js';
import {
  assertLocalDataDir,
  AutomationService,
  databasePathForDataDir,
  MemoriumError,
  MemoryService,
  sha256Hex,
  SqliteDatabase,
  SqliteRepository,
  truncateUtf8,
  extractPassiveHandback,
  hashToolArgs,
  recordStuckSignal,
  type MemoryServiceOptions,
} from '@memorium/core';

export const HOOK_EVENTS = [
  'session-start',
  'pre-compact',
  'session-end',
  'user-prompt',
  'stuck-signal',
  'subagent-stop',
] as const;
export type HookEvent = (typeof HOOK_EVENTS)[number];

export interface HookOutput {
  ok: boolean;
  host: string;
  event: string;
  continue: true;
  session_id: string | null;
  context?: string;
  data?: Record<string, unknown>;
  warning?: string;
  error?: {
    code: string;
    message: string;
    remediation: string;
    details?: Record<string, unknown>;
  };
  hookSpecificOutput?: {
    hookEventName: string;
    additionalContext: string;
  };
}

export interface RunHookOptions {
  host: string;
  event: string;
  input: string | Record<string, unknown>;
  dataDir: string;
  cwd?: string | undefined;
  env?: Record<string, string | undefined>;
  now?: MemoryServiceOptions['now'];
}

const HostSchema = z
  .string()
  .min(1)
  .max(50)
  .regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/, 'Invalid hook host.');

const HookInputSchema = z
  .object({
    session_id: z.string().max(200).optional(),
    memorium_session_id: z.string().max(100).optional(),
    cwd: z.string().min(1).max(4_096).optional(),
    project: z.string().min(1).max(200).optional(),
    prompt: z.string().max(4_000_000).optional(),
    summary: z.string().max(4_000_000).optional(),
    title: z.string().max(20_000).optional(),
    goal: z.string().max(20_000).optional(),
    instructions: z.array(z.string().max(5_000)).max(100).optional(),
    discoveries: z.array(z.string().max(5_000)).max(200).optional(),
    accomplished: z.array(z.string().max(5_000)).max(100).optional(),
    next_steps: z.array(z.string().max(5_000)).max(100).optional(),
    relevant_files: z.array(z.string().max(1_000)).max(100).optional(),
    inbox_key: z.string().min(1).max(200).optional(),
    trigger: z.string().max(100).optional(),
    source: z.string().max(100).optional(),
    tool_name: z.string().min(1).max(200).optional(),
    tool_input: z.unknown().optional(),
    tool_response: z.unknown().optional(),
    tool_result: z.unknown().optional(),
    success: z.boolean().optional(),
    failed: z.boolean().optional(),
    handback: z.string().max(4_000_000).optional(),
    output: z.string().max(4_000_000).optional(),
    key_learnings: z
      .union([z.string().max(4_000_000), z.array(z.string().max(5_000)).max(100)])
      .optional(),
    subagent_id: z.string().max(200).optional(),
    goal_outcome: z.enum(['met', 'unmet']).optional(),
    goal_skill_ids: z.array(z.string().min(1).max(120)).max(50).optional(),
  })
  .passthrough();

type HookInput = z.infer<typeof HookInputSchema>;

const CLAUDE_HOOK_NAMES: Partial<Record<HookEvent, string>> = {
  'session-start': 'SessionStart',
  'pre-compact': 'PreCompact',
  'user-prompt': 'UserPromptSubmit',
  'stuck-signal': 'PostToolUse',
  'subagent-stop': 'SubagentStop',
};

function isHookEvent(value: string): value is HookEvent {
  return (HOOK_EVENTS as readonly string[]).includes(value);
}

function parseHookInput(raw: string | Record<string, unknown>): HookInput {
  let value: unknown = raw;
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (trimmed.length === 0) value = {};
    else {
      try {
        value = JSON.parse(trimmed) as unknown;
      } catch {
        throw new MemoriumError(
          'invalid_argument',
          'Hook input is not valid JSON.',
          'Send a JSON object over stdin (empty input is treated as {}).',
        );
      }
    }
  }
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new MemoriumError(
      'invalid_argument',
      'Hook input must be a JSON object.',
      'Send a JSON object over stdin.',
    );
  }
  const parsed = HookInputSchema.safeParse(value);
  if (!parsed.success) {
    throw new MemoriumError(
      'invalid_argument',
      'Invalid hook input.',
      'Check the hook event payload fields.',
      {
        issues: parsed.error.issues.map((issue) => ({
          path: issue.path.join('.'),
          message: issue.message,
        })),
      },
    );
  }
  return parsed.data;
}

function summaryFieldsFromInput(input: HookInput): {
  title?: string;
  summary?: string;
  goal?: string;
  instructions?: string[];
  discoveries?: string[];
  accomplished?: string[];
  nextSteps?: string[];
  relevantFiles?: string[];
} {
  const fields: {
    title?: string;
    summary?: string;
    goal?: string;
    instructions?: string[];
    discoveries?: string[];
    accomplished?: string[];
    nextSteps?: string[];
    relevantFiles?: string[];
  } = {};
  if (input.title && input.title.trim().length > 0) fields.title = input.title;
  if (input.summary && input.summary.trim().length > 0) fields.summary = input.summary;
  if (input.goal && input.goal.trim().length > 0) fields.goal = input.goal;
  if (input.instructions && input.instructions.length > 0) fields.instructions = input.instructions;
  if (input.discoveries && input.discoveries.length > 0) fields.discoveries = input.discoveries;
  if (input.accomplished && input.accomplished.length > 0) fields.accomplished = input.accomplished;
  if (input.next_steps && input.next_steps.length > 0) fields.nextSteps = input.next_steps;
  if (input.relevant_files && input.relevant_files.length > 0) fields.relevantFiles = input.relevant_files;
  return fields;
}

function promptCaptureEnabled(env: Record<string, string | undefined>): boolean {
  const raw = env.MEMORIUM_HOOK_CAPTURE_PROMPTS ?? env.MEMORIUM_CAPTURE_PROMPTS ?? '';
  return ['1', 'true', 'yes', 'on'].includes(raw.trim().toLowerCase());
}

function passiveCaptureEnabled(env: Record<string, string | undefined>): boolean {
  const raw =
    env.MEMORIUM_HOOK_CAPTURE_PASSIVE ??
    env.MEMORIUM_HOOK_CAPTURE_SUBAGENT ??
    env.MEMORIUM_CAPTURE_PASSIVE ??
    '';
  return ['1', 'true', 'yes', 'on'].includes(raw.trim().toLowerCase());
}

function withHostContext(
  base: Omit<HookOutput, 'hookSpecificOutput'>,
  context: string | undefined,
): HookOutput {
  const output: HookOutput = { ...base };
  if (context && context.length > 0) {
    output.context = context;
    const hookName = CLAUDE_HOOK_NAMES[base.event as HookEvent];
    if (base.host === 'claude-code' && hookName) {
      output.hookSpecificOutput = { hookEventName: hookName, additionalContext: context };
    }
  }
  return output;
}

function safeFailure(host: string, event: string, error: unknown): HookOutput {
  const envelope = errorEnvelope(error);
  return {
    ok: false,
    host,
    event,
    continue: true,
    session_id: null,
    warning: 'Memorium hook failed open; the host session continues.',
    error: envelope.error,
  };
}

function effectiveCwd(input: HookInput, options: RunHookOptions): string {
  return input.cwd ?? options.cwd ?? process.cwd();
}

export async function runHook(options: RunHookOptions): Promise<HookOutput> {
  const rawHost = String(options.host ?? '');
  const rawEvent = String(options.event ?? '');
  try {
    const host = HostSchema.parse(rawHost);
    if (!isHookEvent(rawEvent)) {
      throw new MemoriumError(
        'invalid_argument',
        `Unknown hook event "${scrubSensitiveText(rawEvent)}".`,
        `Use one of: ${HOOK_EVENTS.join(', ')}.`,
      );
    }
    const input = parseHookInput(options.input);
    const env = options.env ?? process.env;
    const cwd = effectiveCwd(input, options);
    const base = (data: Record<string, unknown>, context?: string, sessionId: string | null = null): HookOutput =>
      withHostContext(
        { ok: true, host, event: rawEvent, continue: true, session_id: sessionId, data },
        context,
      );

    if (rawEvent === 'user-prompt') {
      const prompt = input.prompt;
      if (typeof prompt !== 'string' || prompt.trim().length === 0) {
        return base({ captured: false, primed: false, reason: 'no_prompt' });
      }
      const captureEnabled = promptCaptureEnabled(env);
      const dbPath = databasePathForDataDir(options.dataDir);
      if (!captureEnabled && !fs.existsSync(dbPath)) {
        // Sin base local no hay skills que emparejar; no se crea la DB solo por un prompt.
        return base({ captured: false, primed: false, reason: 'opt_in_required' });
      }
    }

    assertLocalDataDir(options.dataDir);
    fs.mkdirSync(options.dataDir, { recursive: true, mode: 0o700 });
    const db = new SqliteDatabase(databasePathForDataDir(options.dataDir));
    try {
      const repo = new SqliteRepository(db);
      const service = new MemoryService({
        repository: repo,
        cwd,
        env,
        ...(options.now ? { now: options.now } : {}),
      });

      if (rawEvent === 'session-start') {
        let sessionId: string | null = null;
        let project: string | null = null;
        let resumed = false;
        const warnings: string[] = [];
        try {
          const started = service.sessionStart({
            host,
            agent: host,
            directory: cwd,
            ...(input.project !== undefined ? { project: input.project } : {}),
            resume: true,
            ...(input.memorium_session_id !== undefined
              ? { parentSessionId: input.memorium_session_id }
              : {}),
          });
          sessionId = started.session.id;
          project = started.session.project;
          resumed = started.resumed_from_session_id !== null;
        } catch (error) {
          if (error instanceof MemoriumError && error.code === 'project_required') {
            warnings.push('project_required');
          } else {
            throw error;
          }
        }
        let assistText = '';
        try {
          const assisted = service.assist({
            kind: 'start',
            cwd: cwd ?? undefined,
            ...(input.project !== undefined ? { project: input.project } : {}),
          });
          assistText = assisted.text;
          if (project === null) project = assisted.project;
        } catch (error) {
          warnings.push(error instanceof MemoriumError ? error.code : 'assist_unavailable');
        }
        let automationApplied = 0;
        let inboxTotal = 0;
        const inboxCounts: Record<string, number> = {};
        try {
          const work = new AutomationService({
            repository: repo,
            workspaceId: service.workspaceId,
            actorId: service.actorId,
            localAdmin: true,
            role: 'owner',
            authKind: 'local',
            sharedTransport: false,
            strictPrivacy: false,
            dataDir: options.dataDir,
            env,
            ...(cwd !== undefined ? { cwd } : {}),
            ...(options.now ? { now: options.now } : {}),
          });
          const run = work.runAutomation({ trigger: 'hook' });
          automationApplied = run.counts.resolved;
          const inbox = work.inbox({ view: 'human', limit: 5 });
          inboxTotal = inbox.total;
          for (const [queue, count] of Object.entries(inbox.counts)) {
            if (typeof count === 'number') inboxCounts[queue] = count;
          }
        } catch (error) {
          warnings.push(error instanceof MemoriumError ? error.code : 'automation_unavailable');
        }
        const inboxDetail = Object.entries(inboxCounts)
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([queue, count]) => `${queue}=${count}`)
          .join(', ');
        const automationContext =
          `\n\n## Bandeja de automatización Memorium\n` +
          `- Automatización determinista aplicada en inicio: ${automationApplied} decisión(es).\n` +
          `- Trabajo pendiente visible: ${inboxTotal}${inboxDetail ? ` (${inboxDetail})` : ''}. ` +
          `Usa work_inbox → work_inspect → work_claim → work_resolve con razón/evidencia/confianza; si no puedes decidir, work_release con outcome="needs_human".\n`;
        const context = assistText
          ? `${AGENT_PROTOCOL_TEXT}\n${assistText}${automationContext}`
          : `${AGENT_PROTOCOL_TEXT}\n(Memorium: sin contexto de proyecto disponible todavía.)\n${automationContext}`;
        return base(
          {
            session_started: sessionId !== null,
            project,
            resumed,
            automation_applied: automationApplied,
            inbox_total: inboxTotal,
            inbox_counts: inboxCounts,
            context_bytes: Buffer.byteLength(context, 'utf8'),
            warnings,
          },
          context,
          sessionId,
        );
      }

      if (rawEvent === 'pre-compact') {
        const active =
          service.lookupSession({
            ...(input.memorium_session_id !== undefined
              ? { sessionId: input.memorium_session_id }
              : {}),
            ...(input.project !== undefined ? { project: input.project } : {}),
            cwd: cwd ?? undefined,
            host,
            activeOnly: true,
          }) ??
          service.lookupSession({
            ...(input.memorium_session_id !== undefined
              ? { sessionId: input.memorium_session_id }
              : {}),
            ...(input.project !== undefined ? { project: input.project } : {}),
            cwd: cwd ?? undefined,
            host,
          });
        const fields = summaryFieldsFromInput(input);
        let summaryPersisted = false;
        const warnings: string[] = [];
        if (active && active.status === 'active' && Object.keys(fields).length > 0) {
          try {
            service.sessionSummary({ sessionId: active.id, ...fields });
            summaryPersisted = true;
          } catch (error) {
            warnings.push(error instanceof MemoriumError ? error.code : 'summary_failed');
          }
        }
        let assistText = '';
        try {
          assistText = service.assist({
            kind: 'start',
            cwd: cwd ?? undefined,
            ...(input.project !== undefined ? { project: input.project } : {}),
            compact: true,
          }).text;
        } catch (error) {
          warnings.push(error instanceof MemoriumError ? error.code : 'assist_unavailable');
        }
        const sessionLine = active
          ? `- Sesión activa: ${active.id}. Persiste el resumen con memory_session_summary antes de compactar; si ya está guardado, no lo repitas.`
          : '- No hay sesión activa rastreada; inicia una con memory_session_start y guarda el resumen con memory_session_finalize.';
        const reminder = `## Pre-compactación Memorium\n${sessionLine}\n- Reintentar finalize no duplica ni reabre la sesión.\n`;
        const context = `${reminder}\n${assistText}`.trimEnd();
        return base(
          {
            session_id: active?.id ?? null,
            summary_persisted: summaryPersisted,
            context_bytes: Buffer.byteLength(context, 'utf8'),
            warnings,
          },
          context,
          active?.id ?? null,
        );
      }

      if (rawEvent === 'session-end') {
        const session =
          service.lookupSession({
            ...(input.memorium_session_id !== undefined
              ? { sessionId: input.memorium_session_id }
              : {}),
            ...(input.project !== undefined ? { project: input.project } : {}),
            cwd: cwd ?? undefined,
            host,
            activeOnly: true,
          }) ??
          service.lookupSession({
            ...(input.memorium_session_id !== undefined
              ? { sessionId: input.memorium_session_id }
              : {}),
            ...(input.project !== undefined ? { project: input.project } : {}),
            cwd: cwd ?? undefined,
            host,
          });
        if (!session) {
          return base({ finalized: false, reason: 'no_session' });
        }
        try {
          const finalized = service.sessionFinalize({
            sessionId: session.id,
            ...summaryFieldsFromInput(input),
            ...(input.goal_outcome !== undefined ? { goalOutcome: input.goal_outcome } : {}),
            ...(input.goal_skill_ids !== undefined ? { goalSkillIds: input.goal_skill_ids } : {}),
          });
          return base(
            {
              finalized: true,
              already_finalized: finalized.already_finalized,
              summary_observation_id: finalized.summary_observation_id,
              finalized_at: finalized.finalized_at,
              ...(input.goal_outcome !== undefined ? { goal_outcome: input.goal_outcome } : {}),
              ...(finalized.goal_report
                ? {
                    goal_report: {
                      outcome: finalized.goal_report.outcome,
                      skill_ids: finalized.goal_report.skill_ids,
                      affected_count: finalized.goal_report.affected_skills.length,
                    },
                  }
                : {}),
            },
            undefined,
            finalized.session.id,
          );
        } catch (error) {
          if (error instanceof MemoriumError && error.code === 'session_already_ended') {
            return base(
              { finalized: false, already_ended: true, reason: 'session_already_ended' },
              undefined,
              session.id,
            );
          }
          throw error;
        }
      }

      if (rawEvent === 'stuck-signal') {
        const nowIso = (options.now ? options.now() : new Date()).toISOString();
        const settings = service.settings;
        const toolName = input.tool_name ?? input.trigger ?? 'tool';
        const argsHash = hashToolArgs(input.tool_input ?? input.tool_result ?? input.tool_response ?? {});
        const failed = input.failed === true || input.success === false;
        const signal = recordStuckSignal({
          dataDir: options.dataDir,
          host,
          sessionId: input.memorium_session_id ?? input.session_id,
          toolName,
          argsHash,
          failed,
          success: input.success,
          now: nowIso,
          repeatThreshold: settings.stuck_repeat_threshold,
          failureThreshold: settings.stuck_failure_threshold,
        });
        let candidateId: string | null = null;
        let candidateStatus: string | null = null;
        let candidateWarning: string | null = null;
        if (signal.should_offer && signal.candidate_dedupe_key) {
          try {
            const offered = service.skillCandidates({
              ...(input.project !== undefined ? { project: input.project } : {}),
              cwd: cwd ?? undefined,
              dedupeKey: signal.candidate_dedupe_key,
              evidence: {
                source: 'stuck_signal',
                tool: toolName.slice(0, 80),
                args_hash: argsHash,
                repeated_count: signal.repeated_count,
                consecutive_failures: signal.consecutive_failures,
                reason: signal.reason,
              },
            });
            candidateId = offered.candidate?.id ?? null;
            candidateStatus = offered.candidate?.status ?? null;
          } catch (error) {
            candidateWarning = error instanceof MemoriumError ? error.code : 'candidate_offer_failed';
          }
        }
        const context = signal.should_offer
          ? [
              '## Señal de atascado Memorium',
              `- Señal local: ${signal.reason} (repeticiones=${signal.repeated_count}, fallos_consecutivos=${signal.consecutive_failures}).`,
              '- Llama a memory_assist(kind="stuck") o memory_search/skill_search antes de reintentar.',
              candidateId
                ? `- Candidato a skill ofertado una sola vez en este episodio (${candidateId}); revísalo con skill_candidates.`
                : '- No hay candidato nuevo que ofrecer en este episodio.',
              '- Señal procesada en local: no se enviaron tool calls ni telemetría al servidor.',
            ].join('\n')
          : undefined;
        return base(
          {
            stuck: signal.stuck,
            offered: signal.should_offer,
            already_offered: signal.already_offered,
            episode_key: signal.episode_key,
            repeated_count: signal.repeated_count,
            consecutive_failures: signal.consecutive_failures,
            reason: signal.reason,
            candidate_id: candidateId,
            candidate_status: candidateStatus,
            ...(candidateWarning ? { candidate_warning: candidateWarning } : {}),
            telemetry_sent: false,
          },
          context,
          input.memorium_session_id ?? input.session_id ?? null,
        );
      }

      if (rawEvent === 'subagent-stop') {
        if (!passiveCaptureEnabled(env)) {
          return base({ captured: false, reason: 'opt_in_required', source: 'subagent_stop' });
        }
        const handback = extractPassiveHandback(
          {
            handback: input.handback,
            summary: input.summary,
            output: input.output,
            key_learnings: input.key_learnings,
            title: input.title,
          },
          service.settings.passive_capture_max_bytes,
        );
        if (!handback) {
          return base({ captured: false, reason: 'empty_or_not_eligible', source: 'subagent_stop' });
        }
        const title =
          input.title && input.title.trim().length > 0
            ? input.title
            : `Subagent handback (${handback.source})`;
        const saved = service.save({
          title,
          content: handback.text,
          type: 'learning',
          scope: 'project',
          origin: 'agent',
          ...(input.project !== undefined ? { project: input.project } : {}),
          ...(cwd ? { cwd } : {}),
        });
        return base(
          {
            captured: saved.outcome === 'created',
            outcome: saved.outcome,
            observation_id: saved.observation.id,
            source: handback.source,
            bytes: handback.bytes,
            candidate_detection_status: saved.candidate_detection_status,
            source_subagent: input.subagent_id ?? null,
          },
          undefined,
          input.memorium_session_id ?? input.session_id ?? null,
        );
      }

      // user-prompt: priming proactivo local + captura opt-in independiente.
      const prompt = input.prompt;
      if (typeof prompt !== 'string' || prompt.trim().length === 0) {
        return base({ captured: false, primed: false, reason: 'no_prompt' });
      }
      let sessionId: string | null = input.memorium_session_id ?? null;
      if (sessionId === null) {
        try {
          const active = service.lookupSession({
            ...(input.project !== undefined ? { project: input.project } : {}),
            cwd: cwd ?? undefined,
            host,
            activeOnly: true,
          });
          sessionId = active?.id ?? null;
        } catch {
          sessionId = null;
        }
      }
      const warnings: string[] = [];
      let primedData = {
        enabled: false,
        matched: false,
        skill_ids: [] as string[],
        bytes: 0,
        tokens_estimate: 0,
        max_skills: 0,
        max_bytes: 0,
        prompt_hash: null as string | null,
      };
      let primingContext: string | undefined;
      try {
        const primed = service.skillPrime({
          query: truncateUtf8(prompt, 4_000).value,
          cwd: cwd ?? undefined,
          ...(input.project !== undefined ? { project: input.project } : {}),
          ...(sessionId !== null ? { sessionId } : {}),
          host,
        });
        primedData = {
          enabled: primed.enabled,
          matched: primed.matched,
          skill_ids: primed.skill_ids,
          bytes: primed.bytes,
          tokens_estimate: primed.tokens_estimate,
          max_skills: primed.max_skills,
          max_bytes: primed.max_bytes,
          prompt_hash: primed.prompt_hash,
        };
        if (primed.matched && primed.context) primingContext = primed.context;
      } catch (error) {
        warnings.push(error instanceof MemoriumError ? error.code : 'priming_unavailable');
      }
      const captureData: Record<string, unknown> = {
        captured: false,
        reason: 'opt_in_required',
      };
      if (promptCaptureEnabled(env)) {
        const sourceInboxId =
          input.inbox_key ??
          `hook:${sha256Hex(`${host}:${input.session_id ?? ''}:${prompt}`)}`;
        const saved = service.savePrompt({
          content: prompt,
          cwd: cwd ?? undefined,
          ...(input.project !== undefined ? { project: input.project } : {}),
          sourceInboxId,
          optIn: true,
        });
        delete captureData.reason;
        Object.assign(captureData, {
          captured: saved.outcome === 'created',
          outcome: saved.outcome,
          prompt_id: saved.prompt.id,
          source_inbox_id: sourceInboxId,
          redaction: saved.redaction,
          truncation: saved.truncation,
        });
      }
      return base(
        {
          ...captureData,
          primed: primedData.matched,
          skill_ids: primedData.skill_ids,
          priming: primedData,
          ...(warnings.length > 0 ? { warnings } : {}),
        },
        primingContext,
        sessionId,
      );
    } finally {
      db.close();
    }
  } catch (error) {
    return safeFailure(rawHost.slice(0, 50), rawEvent.slice(0, 50), error);
  }
}
