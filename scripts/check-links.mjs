#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const skippedDirs = new Set(['node_modules', '.git', 'dist', 'release-out']);

function walk(dir, results = []) {
  if (!fs.existsSync(dir)) return results;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (skippedDirs.has(entry.name)) continue;
    const absolute = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(absolute, results);
    else if (entry.isFile() && entry.name.toLowerCase().endsWith('.md')) results.push(absolute);
  }
  return results;
}

function stripCodeBlocks(text) {
  return text.replace(/```[\s\S]*?```/g, '').replace(/`[^`\n]*`/g, '');
}

function resolveRelative(fromFile, target) {
  let decoded = target;
  try {
    decoded = decodeURIComponent(target);
  } catch {
    // keep raw
  }
  const withoutQuery = (decoded.split('#')[0] ?? '').split('?')[0] ?? '';
  if (!withoutQuery) return null;
  return withoutQuery.startsWith('/')
    ? path.join(root, withoutQuery.slice(1))
    : path.resolve(path.dirname(fromFile), withoutQuery);
}

export function checkLinks() {
  const files = walk(root);
  const broken = [];
  let checked = 0;

  const markdownPattern = /!?\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;

  for (const file of files) {
    const relativeFile = path.relative(root, file).split(path.sep).join('/');
    const raw = fs.readFileSync(file, 'utf8');
    const text = stripCodeBlocks(raw);
    const lines = text.split(/\r?\n/);
    for (let index = 0; index < lines.length; index += 1) {
      const line = lines[index] ?? '';
      for (const match of line.matchAll(markdownPattern)) {
        const target = match[1] ?? '';
        if (!target || target.startsWith('#') || /^(?:https?:|mailto:|tel:|data:)/i.test(target)) continue;
        checked += 1;
        const resolved = resolveRelative(file, target);
        if (resolved && !fs.existsSync(resolved)) {
          broken.push({ file: relativeFile, line: index + 1, target });
        }
      }
    }
  }

  return {
    files: files.length,
    checked,
    broken,
  };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const result = checkLinks();
  console.log(`Enlaces relativos revisados: ${result.checked} en ${result.files} archivos markdown.`);
  if (result.broken.length > 0) {
    for (const item of result.broken) console.error(`ROTO ${item.file}:${item.line} -> ${item.target}`);
    console.error(`Enlaces rotos: ${result.broken.length}`);
    process.exitCode = 1;
  } else {
    console.log('Enlaces relativos: OK');
  }
  if (process.argv.includes('--json')) console.log(JSON.stringify(result));
}
