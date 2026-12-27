import { z } from 'zod';
import { MemoriumError } from './errors.js';

export const SKILL_PACK_FORMAT = 'memorium.skills.pack';
export const SKILL_PACK_VERSION = 1;
export const CONTEXT_TEMPLATE_FORMAT = 'memorium.context.template';
export const CONTEXT_TEMPLATE_VERSION = 1;

const nonEmptyString = z.string().trim().min(1);
const stringList = z.array(nonEmptyString).min(1);
const optionalStringList = z.array(nonEmptyString);

export const SkillPackEntrySchema = z
  .object({
    name: nonEmptyString,
    slug: z.string().trim().min(1).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).optional(),
    summary: nonEmptyString.optional(),
    trigger: nonEmptyString,
    steps: stringList,
    checks: stringList,
    why: nonEmptyString,
    anti_patterns: optionalStringList.optional(),
    references: optionalStringList.optional(),
    tags: optionalStringList.optional(),
    language: nonEmptyString.optional(),
  })
  .strict();
export type SkillPackEntry = z.infer<typeof SkillPackEntrySchema>;

export const SkillPackSchema = z
  .object({
    format: z.literal(SKILL_PACK_FORMAT),
    version: z.literal(SKILL_PACK_VERSION),
    description: z.string().optional(),
    skills: z.array(SkillPackEntrySchema).min(1).max(100),
  })
  .strict();
export type SkillPack = z.infer<typeof SkillPackSchema>;

export const ContextTemplateSchema = z
  .object({
    format: z.literal(CONTEXT_TEMPLATE_FORMAT),
    version: z.literal(CONTEXT_TEMPLATE_VERSION),
    name: nonEmptyString,
    description: z.string().optional(),
    goals: optionalStringList.optional(),
    conventions: optionalStringList.optional(),
    constraints: optionalStringList.optional(),
    references: optionalStringList.optional(),
  })
  .strict();
export type ContextTemplate = z.infer<typeof ContextTemplateSchema>;

function issuesOf(error: z.ZodError): Array<{ path: string; message: string }> {
  return error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message }));
}

export function parseSkillPack(raw: unknown): SkillPack {
  const parsed = SkillPackSchema.safeParse(raw);
  if (!parsed.success) {
    throw new MemoriumError(
      'invalid_argument',
      'Skill pack does not match the memorium.skills.pack v1 schema.',
      'Validate each skill has trigger, steps, checks, why and a unique slug.',
      { issues: issuesOf(parsed.error) },
    );
  }
  const seen = new Set<string>();
  for (const skill of parsed.data.skills) {
    const key = (skill.slug ?? skill.name).toLowerCase();
    if (seen.has(key)) {
      throw new MemoriumError(
        'invalid_argument',
        'Skill pack contains duplicate skill slugs or names.',
        'Give each skill a unique slug.',
        { duplicate: key },
      );
    }
    seen.add(key);
  }
  return parsed.data;
}

export function parseContextTemplate(raw: unknown): ContextTemplate {
  const parsed = ContextTemplateSchema.safeParse(raw);
  if (!parsed.success) {
    throw new MemoriumError(
      'invalid_argument',
      'Project context template does not match memorium.context.template v1.',
      'Provide format, version, name and optional goals/conventions/constraints/references.',
      { issues: issuesOf(parsed.error) },
    );
  }
  return parsed.data;
}
