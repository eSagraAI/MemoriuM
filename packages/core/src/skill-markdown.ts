import { z } from 'zod';
import { MemoriumError } from './errors.js';

/**
 * Intercambio portable de skills con Agent Skills / Claude Code:
 * frontmatter YAML (`name`, `description` obligatorios; extensiones Memorium
 * `slug`, `tags`, `language`) + cuerpo Markdown con secciones legibles.
 */
export const SKILL_MD_FORMAT = 'skill-md-v1';

export interface SkillMarkdownData {
  name: string;
  description: string;
  slug?: string;
  tags: string[];
  language?: string;
  trigger: string;
  steps: string[];
  checks: string[];
  why: string;
  antiPatterns: string[];
  references: string[];
}

const slugRegex = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

const SkillMarkdownSchema = z
  .object({
    name: z.string().trim().min(1).max(200),
    description: z.string().trim().min(1).max(2_000),
    slug: z.string().trim().max(80).regex(slugRegex, 'slug must be lowercase kebab-case').optional(),
    tags: z.array(z.string().trim().min(1).max(80)).max(200).default([]),
    language: z.string().trim().min(2).max(20).optional(),
    trigger: z.string().trim().min(4).max(4_000),
    steps: z.array(z.string().trim().min(1).max(2_000)).min(1).max(50),
    checks: z.array(z.string().trim().min(1).max(2_000)).min(1).max(50),
    why: z.string().trim().min(1).max(4_000),
    antiPatterns: z.array(z.string().trim().min(1).max(2_000)).max(50).default([]),
    references: z.array(z.string().trim().min(1).max(1_000)).max(50).default([]),
  })
  .strict();

type SectionName = 'trigger' | 'steps' | 'checks' | 'why' | 'antiPatterns' | 'references';

const SECTION_ALIASES: Record<string, SectionName> = {
  'when to fire': 'trigger',
  'when to use': 'trigger',
  'when to use it': 'trigger',
  trigger: 'trigger',
  'cuando usarla': 'trigger',
  'cuando usarlo': 'trigger',
  steps: 'steps',
  pasos: 'steps',
  'paso a paso': 'steps',
  checks: 'checks',
  checklist: 'checks',
  comprobaciones: 'checks',
  'como saber que salio bien': 'checks',
  why: 'why',
  'why it works': 'why',
  'por que funciona': 'why',
  'anti-patterns': 'antiPatterns',
  'anti patterns': 'antiPatterns',
  antipatterns: 'antiPatterns',
  'que evitar': 'antiPatterns',
  references: 'references',
  referencias: 'references',
};

function normalizeHeading(raw: string): string {
  return raw
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[:*_`]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function unquote(value: string): string {
  const trimmed = value.trim();
  if (trimmed.startsWith('"') && trimmed.endsWith('"')) {
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      if (typeof parsed === 'string') return parsed;
    } catch {
      return trimmed.slice(1, -1);
    }
  }
  if (trimmed.startsWith("'") && trimmed.endsWith("'")) {
    return trimmed.slice(1, -1).replace(/''/g, "'");
  }
  return trimmed;
}

function parseInlineList(raw: string): string[] {
  const inner = raw.slice(1, -1).trim();
  if (!inner) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (Array.isArray(parsed)) return parsed.map((item) => (typeof item === 'string' ? item : String(item)));
  } catch {
    // Fall back to comma-splitting plain YAML flow sequences.
  }
  const out: string[] = [];
  let current = '';
  let quote: '"' | "'" | null = null;
  for (const char of inner) {
    if (quote) {
      current += char;
      if (char === quote) quote = null;
      continue;
    }
    if (char === '"' || char === "'") {
      quote = char;
      current += char;
      continue;
    }
    if (char === ',') {
      const value = unquote(current);
      if (value.length > 0) out.push(value);
      current = '';
      continue;
    }
    current += char;
  }
  const last = unquote(current);
  if (last.length > 0) out.push(last);
  return out;
}

function parseFrontmatterLength(raw: string): { frontmatter: Record<string, unknown>; body: string; bodyStart: number } {
  if (!raw.startsWith('---')) {
    throw new MemoriumError(
      'invalid_argument',
      'SKILL.md must start with a YAML frontmatter block delimited by ---.',
      'Start the file with ---, include name and description, then close with ---.',
    );
  }
  const match = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(raw);
  if (!match) {
    throw new MemoriumError(
      'invalid_argument',
      'SKILL.md frontmatter is not closed with ---.',
      'Close the YAML frontmatter with a line containing only ---.',
    );
  }
  const lines = (match[1] ?? '').split(/\r?\n/);
  const frontmatter = Object.create(null) as Record<string, unknown>;
  let index = 0;
  const readIndented = (): string[] => {
    const collected: string[] = [];
    while (index < lines.length) {
      const line = lines[index] ?? '';
      if (line.trim().length === 0) {
        collected.push('');
        index += 1;
        continue;
      }
      if (!/^\s+/.test(line)) break;
      collected.push(line);
      index += 1;
    }
    while (collected.length > 0 && collected[collected.length - 1] === '') collected.pop();
    return collected;
  };

  while (index < lines.length) {
    const line = lines[index] ?? '';
    index += 1;
    if (line.trim().length === 0 || line.trimStart().startsWith('#')) continue;
    const keyMatch = /^([A-Za-z0-9_.-]+):(?:\s*(.*))?$/.exec(line);
    if (!keyMatch) continue;
    const key = keyMatch[1] ?? '';
    const rawValue = (keyMatch[2] ?? '').trim();
    if (rawValue === '|' || rawValue === '>') {
      const block = readIndented().map((entry) => entry.replace(/^\s{1,2}/, ''));
      frontmatter[key] = rawValue === '|' ? block.join('\n') : block.join(' ').trim();
      continue;
    }
    if (rawValue.length > 0) {
      if (rawValue.startsWith('[') && rawValue.endsWith(']')) {
        frontmatter[key] = parseInlineList(rawValue);
      } else {
        frontmatter[key] = unquote(rawValue);
      }
      continue;
    }
    // Block list or nested map (metadata is ignored, tags may be a block list).
    const nested = readIndented();
    if (nested.length === 0) {
      frontmatter[key] = '';
      continue;
    }
    const listItems = nested
      .filter((entry) => /^\s*-\s?/.test(entry))
      .map((entry) => unquote(entry.replace(/^\s*-\s?/, '')));
    if (listItems.length > 0 && nested.every((entry) => entry.trim() === '' || /^\s*-\s?/.test(entry))) {
      frontmatter[key] = listItems;
    } else {
      const map: Record<string, unknown> = Object.create(null);
      for (const entry of nested) {
        const mapMatch = /^\s+([A-Za-z0-9_.-]+):\s*(.*)$/.exec(entry);
        if (!mapMatch) continue;
        map[mapMatch[1] ?? ''] = unquote((mapMatch[2] ?? '').trim());
      }
      frontmatter[key] = map;
    }
  }
  return { frontmatter, body: raw.slice(match[0].length), bodyStart: match[0].length };
}

function stringField(value: unknown): string | undefined {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return undefined;
}

function listField(value: unknown): string[] {
  if (Array.isArray(value)) return value.map((item) => stringField(item) ?? '').filter((item) => item.length > 0);
  if (typeof value === 'string' && value.trim().length > 0) return [value.trim()];
  return [];
}

/**
 * Parsea un SKILL.md portable (frontmatter YAML + secciones Markdown) y valida
 * los campos mínimos que necesita Memorium. Lanza `invalid_argument` estructurado.
 */
export function parseSkillMarkdown(raw: string): SkillMarkdownData {
  if (typeof raw !== 'string' || raw.trim().length === 0) {
    throw new MemoriumError(
      'invalid_argument',
      'SKILL.md content is empty.',
      'Provide a Markdown file with YAML frontmatter and trigger/steps/checks/why sections.',
    );
  }
  const { frontmatter, body } = parseFrontmatterLength(raw);
  const sections: Record<SectionName, string[]> = {
    trigger: [],
    steps: [],
    checks: [],
    why: [],
    antiPatterns: [],
    references: [],
  };
  let current: SectionName | null = null;
  let listItemIndex = -1;
  for (const line of body.split(/\r?\n/)) {
    const heading = /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line);
    if (heading) {
      const alias = SECTION_ALIASES[normalizeHeading(heading[2] ?? '')];
      current = alias ?? null;
      listItemIndex = -1;
      continue;
    }
    if (current === null) continue;
    if (current === 'trigger' || current === 'why') {
      sections[current].push(line);
      continue;
    }
    const item = /^\s*(?:[-*+]|\d+[.)])\s+(.*)$/.exec(line);
    if (item) {
      sections[current].push(item[1] ?? '');
      listItemIndex = sections[current].length - 1;
      continue;
    }
    if (line.length > 0 && /^\s/.test(line) && listItemIndex >= 0) {
      const continuation = line.startsWith('  ') ? line.slice(2) : line.replace(/^\s/, '');
      const items = sections[current];
      items[listItemIndex] = `${items[listItemIndex] ?? ''}\n${continuation}`;
      continue;
    }
  }

  const trigger = sections.trigger.join('\n').trim();
  const why = sections.why.join('\n').trim();
  const steps = sections.steps.map((item) => item.replace(/\r\n/g, '\n').trim()).filter((item) => item.length > 0);
  const checks = sections.checks.map((item) => item.replace(/\r\n/g, '\n').trim()).filter((item) => item.length > 0);
  const antiPatterns = sections.antiPatterns
    .map((item) => item.replace(/\r\n/g, '\n').trim())
    .filter((item) => item.length > 0);
  const references = sections.references
    .map((item) => item.replace(/\r\n/g, '\n').trim())
    .filter((item) => item.length > 0);

  const candidate: Record<string, unknown> = {
    name: stringField(frontmatter.name) ?? '',
    description: stringField(frontmatter.description) ?? stringField(frontmatter.summary) ?? '',
    tags: listField(frontmatter.tags),
    trigger,
    steps,
    checks,
    why,
    antiPatterns,
    references,
  };
  const slug = stringField(frontmatter.slug);
  if (slug !== undefined && slug.trim().length > 0) candidate.slug = slug.trim();
  const language = stringField(frontmatter.language);
  if (language !== undefined && language.trim().length > 0) candidate.language = language.trim();

  const parsed = SkillMarkdownSchema.safeParse(candidate);
  if (!parsed.success) {
    throw new MemoriumError(
      'invalid_argument',
      'SKILL.md does not match the portable skill format.',
      'Include YAML frontmatter name/description and Markdown sections: When to fire, Steps, Checks, Why it works (plus optional Anti-patterns and References).',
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

function quote(value: string): string {
  return JSON.stringify(value);
}

function encodeList(items: readonly string[], ordered: boolean): string[] {
  const lines: string[] = [];
  items.forEach((item, index) => {
    const itemLines = item.replace(/\r\n/g, '\n').split('\n');
    const marker = ordered ? `${index + 1}.` : '-';
    lines.push(`${marker} ${itemLines[0] ?? ''}`);
    for (const continuation of itemLines.slice(1)) lines.push(`  ${continuation}`);
  });
  return lines;
}

/** Serializa una skill como SKILL.md portable con frontmatter YAML y secciones legibles. */
export function serializeSkillMarkdown(data: SkillMarkdownData): string {
  const frontmatter: string[] = [
    '---',
    `name: ${quote(data.name)}`,
    `description: ${quote(data.description)}`,
  ];
  if (data.slug) frontmatter.push(`slug: ${quote(data.slug)}`);
  if (data.tags.length > 0) frontmatter.push(`tags: [${data.tags.map(quote).join(', ')}]`);
  if (data.language) frontmatter.push(`language: ${quote(data.language)}`);
  frontmatter.push('---');
  const body: string[] = [
    '## When to fire',
    data.trigger.trim(),
    '',
    '## Steps',
    ...encodeList(data.steps, true),
    '',
    '## Checks',
    ...encodeList(data.checks, false),
    '',
    '## Why it works',
    data.why.trim(),
  ];
  if (data.antiPatterns.length > 0) {
    body.push('', '## Anti-patterns', ...encodeList(data.antiPatterns, false));
  }
  if (data.references.length > 0) {
    body.push('', '## References', ...encodeList(data.references, false));
  }
  return `${frontmatter.join('\n')}\n${body.join('\n')}\n`;
}
