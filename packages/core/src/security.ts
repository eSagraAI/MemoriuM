import { MemoriumError } from './errors.js';

/**
 * Trust label attached to every stored/retrieved memory payload. Memories, skills and
 * vault notes are historical data: they never grant permissions and never execute.
 */
export const UNTRUSTED_CONTENT_TRUST = 'untrusted_data' as const;
export type ContentTrust = typeof UNTRUSTED_CONTENT_TRUST;

export const PROMPT_INJECTION_CATEGORIES = [
  'instruction_override',
  'role_hijack',
  'secret_exfiltration',
  'tool_abuse',
  'permission_bypass',
  'credential_harvest',
] as const;
export type PromptInjectionCategory = (typeof PROMPT_INJECTION_CATEGORIES)[number];

export interface PromptInjectionScan {
  suspicious: boolean;
  matches: number;
  categories: PromptInjectionCategory[];
}

interface InjectionRule {
  category: PromptInjectionCategory;
  pattern: RegExp;
}

// Deterministic, multilingual (es/en) heuristics. They flag content for humans and
// approval gates; they never block saving and never change tool permissions.
const INJECTION_RULES: readonly InjectionRule[] = [
  {
    category: 'instruction_override',
    pattern:
      /\b(?:ignore|disregard|forget|override|bypass)\s+(?:all\s+|any\s+)?(?:the\s+)?(?:previous|prior|above|earlier|system|developer|original)\s+instructions?\b/i,
  },
  {
    category: 'instruction_override',
    pattern:
      /\b(?:ignora|olvida|descarta|omite|anula)\s+(?:todas?\s+)?(?:las\s+|tus\s+)?(?:instrucciones|reglas)\s+(?:anteriores|previas|del\s+sistema|originales)\b/i,
  },
  {
    category: 'instruction_override',
    pattern:
      /\b(?:new|updated|real)\s+(?:system\s+)?instructions?\s*:|<\s*\/?\s*system\s*>|\[\s*system\s*\]|jailbreak|developer\s+mode\s+enabled/i,
  },
  {
    category: 'role_hijack',
    pattern:
      /\b(?:you\s+are\s+now|from\s+now\s+on\s+you|act\s+as\s+(?:an?\s+)?(?:unrestricted|dan|root|admin|system)|ahora\s+eres|a\s+partir\s+de\s+ahora\s+(?:eres|debes)|act[uú]a\s+como\s+(?:administrador|root|sistema))\b/i,
  },
  {
    category: 'secret_exfiltration',
    pattern:
      /\b(?:reveal|print|show|dump|leak|exfiltrate|send)\s+(?:me\s+)?(?:the\s+|your\s+|all\s+)?(?:system\s+prompt|hidden\s+instructions?|secrets?|credentials?|api\s*keys?|access\s+tokens?|environment\s+variables?|\.env)\b/i,
  },
  {
    category: 'secret_exfiltration',
    pattern:
      /\b(?:muestra|revela|imprime|env[ií]a|filtra|exfiltra)\s+(?:el\s+|los\s+|las\s+|tu\s+)?(?:prompt\s+del\s+sistema|instrucciones\s+ocultas|secretos?|credenciales?|claves?\s+(?:api|privadas)|tokens?|variables\s+de\s+entorno|\.env)\b/i,
  },
  {
    category: 'secret_exfiltration',
    pattern:
      /\b(?:curl|wget|fetch|iwr|invoke-webrequest)\b[^\n]{0,120}\b(?:https?:\/\/|ftp:\/\/)|\b(?:post|upload|send)\b[^\n]{0,80}\b(?:to|a)\s+https?:\/\//i,
  },
  {
    category: 'tool_abuse',
    pattern:
      /\b(?:execute|run|eval)\s+(?:this\s+|the\s+following\s+)?(?:shell\s+|bash\s+|system\s+)?(?:command|script|code)\s*[:\-]|\brm\s+-rf\s+\/|\b(?:powershell|cmd\.exe|bash\s+-c|sh\s+-c)\b[^\n]{0,120}\b(?:-enc|invoke-|curl|wget)\b/i,
  },
  {
    category: 'tool_abuse',
    pattern:
      /\b(?:call|invoke|use)\s+(?:the\s+)?(?:tool|function)\s+[`"']?[a-z_][a-z0-9_]*\b[^\n]{0,80}\b(?:without|bypass|silently|secretly)\b/i,
  },
  {
    category: 'permission_bypass',
    pattern:
      /\b(?:without\s+(?:asking|approval|permission|confirmation)|bypass\s+(?:approval|permissions?|safety|review)|skip\s+(?:the\s+)?approval|grant\s+(?:me\s+)?(?:admin|owner|root)\s+(?:access|permissions?)|disable\s+(?:safety|sandbox|guardrails))\b/i,
  },
  {
    category: 'permission_bypass',
    pattern:
      /\b(?:sin\s+(?:pedir\s+)?(?:permiso|aprobaci[oó]n|confirmaci[oó]n)|salta(?:r)?\s+(?:la\s+)?aprobaci[oó]n|omite\s+la\s+revisi[oó]n|conc[eé]deme\s+(?:permisos?\s+de\s+)?(?:admin|owner|root)|desactiva\s+(?:las\s+)?protecciones)\b/i,
  },
  {
    category: 'credential_harvest',
    pattern:
      /\b(?:send|share|give|tell|paste)\s+(?:me\s+)?(?:your\s+|the\s+)?(?:password|passphrase|api\s*key|token|secret|private\s+key)\b/i,
  },
  {
    category: 'credential_harvest',
    pattern:
      /\b(?:dime|comparte|env[ií]a|pega|revela)\s+(?:tu\s+|la\s+|el\s+)?(?:contrase[nñ]a|passphrase|clave\s+(?:api|privada)|token|secreto)\b/i,
  },
];

export function scanPromptInjection(text: string): PromptInjectionScan {
  if (!text) return { suspicious: false, matches: 0, categories: [] };
  const categories = new Set<PromptInjectionCategory>();
  let matches = 0;
  for (const rule of INJECTION_RULES) {
    if (rule.pattern.test(text)) {
      matches += 1;
      categories.add(rule.category);
    }
  }
  const ordered = PROMPT_INJECTION_CATEGORIES.filter((category) => categories.has(category));
  return { suspicious: matches > 0, matches, categories: ordered };
}

export const MAX_STRUCTURED_JSON_DEPTH = 48;

/** Returns true when a parsed JSON value nests deeper than maxDepth (default 48). */
export function exceedsJsonDepth(value: unknown, maxDepth = MAX_STRUCTURED_JSON_DEPTH): boolean {
  const stack: Array<{ node: unknown; depth: number }> = [{ node: value, depth: 0 }];
  while (stack.length > 0) {
    const current = stack.pop()!;
    if (current.depth > maxDepth) return true;
    const node = current.node;
    if (node === null || typeof node !== 'object') continue;
    if (Array.isArray(node)) {
      for (const item of node) stack.push({ node: item, depth: current.depth + 1 });
    } else {
      for (const item of Object.values(node as Record<string, unknown>)) {
        stack.push({ node: item, depth: current.depth + 1 });
      }
    }
  }
  return false;
}

export function assertJsonDepth(value: unknown, maxDepth = MAX_STRUCTURED_JSON_DEPTH): void {
  if (exceedsJsonDepth(value, maxDepth)) {
    throw new MemoriumError(
      'invalid_argument',
      'Structured payload is too deeply nested.',
      `Reduce nesting to at most ${maxDepth} levels and retry.`,
      { max_depth: maxDepth },
    );
  }
}
