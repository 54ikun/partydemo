// Source collection and brace/lexical helpers for the performance scanner.
// Zero dependencies: it does not need a TypeScript parser, only a conservative
// mask so regex checks do not read comments or string bodies as code.

import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { extname, join, relative, sep } from 'node:path';

export const CODE_EXTS = new Set(['.js', '.mjs', '.cjs', '.jsx', '.ts', '.tsx']);

const SKIP_DIRS = new Set([
  '.git', 'node_modules', 'dist', 'build-cache', 'coverage',
  '.perf-audit', '.asset-audit', '.asset-search', '.claude', '.cursor',
  'public', 'engine', 'runtime', 'vendor', 'release', 'releases',
  'test', 'tests', '__tests__', 'fixtures',
]);

const SOURCE_ROOTS = ['src', 'zoo', 'game', 'app', 'scripts/src'];
const BUNDLE_ROOTS = ['assets', 'js', 'dist/assets', 'public/assets', 'engine'];

export function toPosix(value) {
  return value.split(sep).join('/');
}

export function walkFiles(root, opts = {}) {
  const skip = opts.skipDirs || SKIP_DIRS;
  const result = [];
  const visit = (dir) => {
    let entries;
    try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) {
        if (!skip.has(entry.name)) visit(join(dir, entry.name));
        continue;
      }
      if (entry.isFile()) result.push(join(dir, entry.name));
    }
  };
  visit(root);
  return result;
}

export function collectCode(root, mode) {
  const roots = mode === 'bundle' ? BUNDLE_ROOTS : SOURCE_ROOTS;
  const seen = new Set();
  const files = [];
  for (const item of roots) {
    const absolute = join(root, item);
    if (!existsSync(absolute)) continue;
    let info;
    try { info = statSync(absolute); } catch { continue; }
    const list = info.isDirectory() ? walkFiles(absolute) : [absolute];
    for (const file of list) {
      if (!CODE_EXTS.has(extname(file).toLowerCase())) continue;
      if (seen.has(file)) continue;
      seen.add(file);
      files.push(file);
    }
  }
  return files;
}

function isRegexStart(prevChar, prevWord) {
  if (!prevChar) return true;
  if ('=([{,;:!&|?+-*%^~<>'.includes(prevChar)) return true;
  return ['return', 'typeof', 'case', 'in', 'of', 'delete', 'void', 'instanceof', 'new', 'do', 'else', 'yield', 'await'].includes(prevWord);
}

/**
 * Return two views of the same length:
 * - masked: comments and string/template bodies replaced by spaces (code only)
 * - code: comments removed, string literals kept (for checks that need literal text)
 * Newlines are preserved in both so line numbers stay stable.
 */
export function maskSource(text) {
  const masked = text.split('');
  const code = text.split('');
  const n = text.length;
  let i = 0;
  let prevChar = '';
  let prevWord = '';

  const blank = (buffer, from, to) => {
    for (let k = from; k < to && k < n; k += 1) {
      if (buffer[k] !== '\n') buffer[k] = ' ';
    }
  };

  while (i < n) {
    const char = text[i];
    const next = text[i + 1];

    if (char === '/' && next === '/') {
      const start = i;
      while (i < n && text[i] !== '\n') i += 1;
      blank(masked, start, i);
      blank(code, start, i);
      continue;
    }

    if (char === '/' && next === '*') {
      const start = i;
      i += 2;
      while (i < n && !(text[i] === '*' && text[i + 1] === '/')) i += 1;
      i = Math.min(i + 2, n);
      blank(masked, start, i);
      blank(code, start, i);
      continue;
    }

    if (char === '"' || char === "'" || char === '`') {
      const quote = char;
      const start = i;
      i += 1;
      while (i < n) {
        if (text[i] === '\\') { i += 2; continue; }
        if (text[i] === quote) { i += 1; break; }
        i += 1;
      }
      blank(masked, start, i);
      // Keep the literal in `code`; only its quotes remain structural noise.
      prevChar = quote;
      prevWord = '';
      continue;
    }

    if (char === '/' && isRegexStart(prevChar, prevWord)) {
      const start = i;
      i += 1;
      let inClass = false;
      while (i < n) {
        const ch = text[i];
        if (ch === '\\') { i += 2; continue; }
        if (ch === '[') inClass = true;
        else if (ch === ']') inClass = false;
        else if (ch === '/' && !inClass) { i += 1; break; }
        else if (ch === '\n') break;
        i += 1;
      }
      while (i < n && /[a-z]/i.test(text[i])) i += 1;
      blank(masked, start, i);
      blank(code, start, i);
      prevChar = '/';
      prevWord = '';
      continue;
    }

    if (!/\s/.test(char)) {
      prevChar = char;
      if (/[\w$]/.test(char)) prevWord += char;
      else prevWord = '';
    }
    i += 1;
  }

  return { masked: masked.join(''), code: code.join('') };
}

export function lineStarts(text) {
  const starts = [0];
  for (let i = 0; i < text.length; i += 1) {
    if (text[i] === '\n') starts.push(i + 1);
  }
  return starts;
}

export function indexToLine(starts, index) {
  let low = 0;
  let high = starts.length - 1;
  while (low <= high) {
    const mid = (low + high) >> 1;
    if (starts[mid] <= index) low = mid + 1;
    else high = mid - 1;
  }
  return Math.max(0, high);
}

export function matchBrace(text, openIndex) {
  if (text[openIndex] !== '{') return -1;
  let depth = 0;
  for (let i = openIndex; i < text.length; i += 1) {
    if (text[i] === '{') depth += 1;
    else if (text[i] === '}') {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

export function matchParen(text, openIndex) {
  if (text[openIndex] !== '(') return -1;
  let depth = 0;
  for (let i = openIndex; i < text.length; i += 1) {
    if (text[i] === '(') depth += 1;
    else if (text[i] === ')') {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

const NOT_FUNCTION = new Set([
  'if', 'for', 'while', 'switch', 'catch', 'function', 'return', 'else',
  'do', 'try', 'with', 'typeof', 'new', 'delete', 'void', 'in', 'of',
]);

function previousNonSpace(text, index) {
  for (let i = index - 1; i >= 0; i -= 1) {
    if (!/\s/.test(text[i])) return text[i];
  }
  return '';
}

/**
 * Find the body brace after a signature. TypeScript object return types look
 * like `): { a: number } {`; the first brace belongs to the type, so skip
 * balanced type braces until the real body brace.
 */
function findBodyBrace(text, from) {
  let i = from;
  while (i < text.length) {
    const char = text[i];
    if (char === '{') {
      const prev = previousNonSpace(text, i);
      const typeBrace = prev === ':' || prev === '|' || prev === '&' || prev === '<' || prev === ',';
      if (typeBrace) {
        const close = matchBrace(text, i);
        if (close < 0) return -1;
        i = close + 1;
        continue;
      }
      return i;
    }
    if (char === ';' || char === '}') return -1;
    i += 1;
  }
  return -1;
}

function findExpressionEnd(text, from) {
  let paren = 0;
  let brace = 0;
  let bracket = 0;
  for (let i = from; i < text.length; i += 1) {
    const char = text[i];
    if (char === '(') paren += 1;
    else if (char === ')') {
      if (paren === 0 && brace === 0 && bracket === 0) return i;
      if (paren > 0) paren -= 1;
    } else if (char === '{') brace += 1;
    else if (char === '}') {
      if (brace === 0 && paren === 0 && bracket === 0) return i;
      if (brace > 0) brace -= 1;
    } else if (char === '[') bracket += 1;
    else if (char === ']') bracket -= 1;
    else if ((char === ';' || char === '\n') && paren === 0 && brace === 0 && bracket === 0) return i;
  }
  return text.length;
}

/**
 * Approximate function/method bodies. The regexes run on the masked text, so
 * braces in strings and comments cannot create bogus ranges.
 */
export function findFunctionRanges(masked) {
  const ranges = [];
  const seen = new Set();
  const add = (name, start, open, end) => {
    if (!name || NOT_FUNCTION.has(name)) return;
    const bodyEnd = end === undefined ? matchBrace(masked, open) : end;
    if (bodyEnd < 0 || bodyEnd <= open) return;
    const key = name + ':' + open;
    if (seen.has(key)) return;
    seen.add(key);
    ranges.push({ name, start, open, end: bodyEnd });
  };

  for (const match of masked.matchAll(/\bfunction\s+([A-Za-z_$][\w$]*)\s*(?:<[^<>]*>)?\s*\(/g)) {
    const openParen = match.index + match[0].lastIndexOf('(');
    const closeParen = matchParen(masked, openParen);
    if (closeParen < 0) continue;
    const body = findBodyBrace(masked, closeParen + 1);
    if (body >= 0) add(match[1], match.index + match[0].indexOf(match[1]), body);
  }

  for (const match of masked.matchAll(/(?:^|[;}\n])\s*(?:(?:public|private|protected|static|readonly|abstract|override|declare|accessor|async|get|set)\s+)*([A-Za-z_$][\w$]*)\s*(?:<[^<>]*>)?\s*\(/g)) {
    const openParen = match.index + match[0].lastIndexOf('(');
    const closeParen = matchParen(masked, openParen);
    if (closeParen < 0) continue;
    let next = closeParen + 1;
    while (next < masked.length && /\s/.test(masked[next])) next += 1;
    if (masked[next] !== ':' && masked[next] !== '{') continue;
    const body = findBodyBrace(masked, next);
    if (body >= 0) add(match[1], match.index + match[0].indexOf(match[1]), body);
  }

  for (const match of masked.matchAll(/\b([A-Za-z_$][\w$]*)\s*=\s*(?:async\s+)?(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*(?::\s*[^;{}]+?)?\s*=>\s*\{/g)) {
    add(match[1], match.index + match[0].indexOf(match[1]), match.index + match[0].lastIndexOf('{'));
  }

  for (const match of masked.matchAll(/\b([A-Za-z_$][\w$]*)\s*=\s*(?:async\s+)?(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*(?::\s*[^;{}]+?)?\s*=>\s*/g)) {
    const arrowEnd = match.index + match[0].length;
    if (masked[arrowEnd] === '{') continue;
    const end = findExpressionEnd(masked, arrowEnd);
    add(match[1], match.index + match[0].indexOf(match[1]), arrowEnd, end);
  }
  return ranges;
}

export function findLoopRanges(masked) {
  const ranges = [];
  const add = (start, open) => {
    const close = matchBrace(masked, open);
    if (close >= 0) ranges.push({ start, open, end: close });
  };
  const addExpression = (start, open) => {
    const end = findExpressionEnd(masked, open);
    if (end > open) ranges.push({ start, open, end });
  };
  for (const match of masked.matchAll(/\b(?:for|while)\s*\(/g)) {
    const open = match.index + match[0].lastIndexOf('(');
    const close = matchParen(masked, open);
    if (close < 0) continue;
    let cursor = close + 1;
    while (cursor < masked.length && /\s/.test(masked[cursor])) cursor += 1;
    if (masked[cursor] === '{') add(match.index, cursor);
    else addExpression(match.index, cursor);
  }
  for (const match of masked.matchAll(/\bdo\s*\{/g)) {
    add(match.index, match.index + match[0].lastIndexOf('{'));
  }
  for (const match of masked.matchAll(/\.(?:forEach|map|flatMap|filter|reduce)\s*\(\s*(?:async\s+)?(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*=>\s*\{/g)) {
    add(match.index, match.index + match[0].lastIndexOf('{'));
  }
  for (const match of masked.matchAll(/\.(?:forEach|map|flatMap|filter|reduce)\s*\(\s*function\s*(?:[A-Za-z_$][\w$]*)?\s*\([^)]*\)\s*\{/g)) {
    add(match.index, match.index + match[0].lastIndexOf('{'));
  }
  for (const match of masked.matchAll(/\.(?:forEach|map|flatMap|filter|reduce)\s*\(\s*(?:async\s+)?(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*=>\s*/g)) {
    const arrowEnd = match.index + match[0].length;
    if (masked[arrowEnd] === '{') continue;
    addExpression(match.index, arrowEnd);
  }
  return ranges;
}

export function findFrameHooks(masked) {
  const ranges = [];
  const registrations = [];
  const callbackNames = new Set();
  const hook = '(?:requestAnimationFrame|setAnimationLoop|onTick|onUpdate|onFrame|addTick|addUpdate|registerTick|everyFrame|onBeforeRender|onAfterRender)';
  const call = new RegExp('\\b' + hook + '\\s*\\(', 'g');
  for (const match of masked.matchAll(call)) {
    const before = masked.slice(Math.max(0, match.index - 12), match.index);
    if (/function\s+$/.test(before)) continue;
    const open = match.index + match[0].lastIndexOf('(');
    const close = matchParen(masked, open);
    if (close < 0) continue;
    let after = close + 1;
    while (after < masked.length && /\s/.test(masked[after])) after += 1;
    if (masked[after] === '{' && (match.index === 0 || /\n\s*$/.test(before))) continue;
    const arg = masked.slice(open + 1, close).trim();
    if (!arg) continue;
    const registration = { start: match.index, open, end: close, kind: 'hook-call', callbackName: null };
    if (arg.includes('=>') || /^(?:async\s+)?function\b/.test(arg) || arg.startsWith('(')) {
      ranges.push({ start: match.index, open, end: close, kind: 'hook-call' });
      registrations.push(registration);
      continue;
    }
    const bare = arg.match(/^([A-Za-z_$][\w$]*)$/);
    if (bare) {
      callbackNames.add(bare[1]);
      registration.callbackName = bare[1];
      registrations.push(registration);
      continue;
    }
    const member = arg.match(/\b([A-Za-z_$][\w$]*)\s*(?:\.bind\s*\(|$)/);
    if (member) {
      callbackNames.add(member[1]);
      registration.callbackName = member[1];
    }
    registrations.push(registration);
  }
  return { ranges, callbackNames, registrations };
}

export function findRafRanges(masked) {
  return findFrameHooks(masked).ranges;
}

export function readText(path) {
  try { return readFileSync(path, 'utf8'); } catch { return ''; }
}

export function relativePath(root, file) {
  return toPosix(relative(root, file));
}
