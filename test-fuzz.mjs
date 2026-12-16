// SPDX-License-Identifier: MIT
// Differential fuzz test: random inputs (serialized with random JSON
// whitespace and string escapes) are run through main.ts and compared
// byte for byte against a naive reference implementation below.
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

let seed = 20261216;
const rnd = () => {
  seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const ri = (n) => Math.floor(rnd() * n);
const pick = (a) => a[ri(a.length)];

const KEYS = ['a', 'b', 'user', 'name', 'a.b', 'x,y', 'q"q', '__proto__', 'constructor',
  'toString', '10', '2', '1', 'Zeta', 'alpha', 'é', '😀', '', 'ｚ', 'a-b', 'a0',
  ' spaced ', 'tab\tkey', 'new\nline', 'cr\rkey', 'deep', 'id', 'value', 'x/y',
  'back\\slash', 'dot.', '...', 'éclair', 'nested.name', 'user.name'];
const STRINGS = ['', 'plain', 'a,b', 'say "hi"', 'line1\nline2', 'cr\rhere', 'tab\there',
  '  padded  ', 'ünïcödé ✓', '😀 emoji', '"', ',', 'a"b,c\nd\re', 'back\\slash',
  'slash/path', 'x'.repeat(300), 'trailing ', ' leading', 'null', 'true', '[]', '{}'];
const NUMBERS = [0, -0, 1, -2.5, 1e21, 1e-7, 0.000001, 9007199254740991, 123.456, -1e-10, 42];

function genLeaf() {
  const r = rnd();
  if (r < 0.4) return pick(STRINGS);
  if (r < 0.65) return pick(NUMBERS);
  if (r < 0.8) return rnd() < 0.5;
  if (r < 0.9) return null;
  return genArray(0);
}
function genArray(depth) {
  const arr = [];
  const n = ri(6);
  for (let i = 0; i < n; i++) {
    const r = rnd();
    if (depth < 2 && r < 0.2) arr.push(genArray(depth + 1));
    else if (depth < 2 && r < 0.4) arr.push(genObject(depth + 1, 3));
    else arr.push(genLeafShallow());
  }
  return arr;
}
function genLeafShallow() {
  const r = rnd();
  if (r < 0.5) return pick(STRINGS);
  if (r < 0.8) return pick(NUMBERS);
  return rnd() < 0.5 ? true : null;
}
function genObject(depth, maxKeys) {
  const obj = Object.create(null);
  const keys = [...KEYS].sort(() => rnd() - 0.5).slice(0, ri(maxKeys + 1));
  for (const k of keys) {
    obj[k] = depth < 4 && rnd() < 0.3 ? genObject(depth + 1, 4) : genLeaf();
  }
  return obj;
}
function flatNames(row) {
  const names = [];
  (function w(o, p) {
    for (const k of Object.keys(o)) {
      const v = o[k];
      const path = p === '' ? k : p + '.' + k;
      if (v !== null && typeof v === 'object' && !Array.isArray(v)) w(v, path);
      else names.push(path);
    }
  })(row, '');
  return names;
}
function genRow() {
  for (;;) {
    const row = genObject(0, 7);
    const names = flatNames(row);
    if (new Set(names).size === names.length) return row; // no duplicate column
  }
}

// Serialize with random whitespace and random string escapes.
function serString(s) {
  let out = '"';
  for (const ch of s) {
    const cp = ch.codePointAt(0);
    const r = rnd();
    if (ch === '"') out += r < 0.5 ? '\\"' : '\\u0022';
    else if (ch === '\\') out += '\\\\';
    else if (ch === '\n') out += r < 0.5 ? '\\n' : '\\u000A';
    else if (ch === '\r') out += r < 0.5 ? '\\r' : '\\u000d';
    else if (ch === '\t') out += '\\t';
    else if (cp < 0x20) out += '\\u' + cp.toString(16).padStart(4, '0');
    else if (ch === '/' && r < 0.3) out += '\\/';
    else if (r < 0.15) {
      if (cp > 0xffff) {
        const v = cp - 0x10000;
        out += '\\u' + (0xd800 + (v >> 10)).toString(16) + '\\u' + (0xdc00 + (v & 0x3ff)).toString(16);
      } else out += '\\u' + cp.toString(16).padStart(4, '0');
    } else out += ch;
  }
  return out + '"';
}
const ws = () => pick(['', ' ', '\n', '\t', '  ', '\r\n']);
function serialize(v) {
  if (v === null) return 'null';
  if (Array.isArray(v)) return '[' + ws() + v.map(serialize).join(',' + ws()) + ws() + ']';
  if (typeof v === 'object') {
    return '{' + ws() + Object.keys(v).map((k) => serString(k) + ws() + ':' + ws() + serialize(v[k])).join(',' + ws()) + ws() + '}';
  }
  if (typeof v === 'string') return serString(v);
  return String(v);
}

// Naive reference.
function naive(rows) {
  const esc = (s) => (s.includes(',') || s.includes('"') || s.includes('\n') || s.includes('\r'))
    ? '"' + s.split('"').join('""') + '"' : s;
  const cell = (v) => v === null ? '' : typeof v === 'string' ? esc(v)
    : typeof v === 'number' ? String(v) : typeof v === 'boolean' ? String(v)
    : esc(JSON.stringify(v));
  const cols = new Set();
  const maps = rows.map((row) => {
    const m = new Map();
    (function w(o, p) {
      for (const k of Object.keys(o)) {
        const v = o[k];
        const path = p === '' ? k : p + '.' + k;
        if (v !== null && typeof v === 'object' && !Array.isArray(v)) w(v, path);
        else { cols.add(path); m.set(path, cell(v)); }
      }
    })(row, '');
    return m;
  });
  const sorted = [...cols].sort();
  const lines = [sorted.map(esc).join(',')];
  for (const m of maps) lines.push(sorted.map((c) => m.get(c) ?? '').join(','));
  return lines.join('\n') + '\n';
}

const cases = [];
for (let c = 0; c < 30; c++) {
  const rows = [];
  const n = ri(61);
  for (let i = 0; i < n; i++) rows.push(genRow());
  cases.push(rows);
}
cases.push([], [Object.create(null)], [{ a: {} }, { b: { c: {} } }]);
// Wide sparse: >256 columns, mostly near-empty rows (gap path), one empty row.
{
  const wide = [];
  const first = Object.create(null);
  for (let i = 0; i < 320; i++) first['col' + i] = i;
  wide.push(first, Object.create(null));
  for (let r = 0; r < 40; r++) {
    const row = Object.create(null);
    row['col' + ((r * 37) % 320)] = 'v,' + r;
    row.nested = { ['k' + (r % 5)]: r };
    wide.push(row);
  }
  cases.push(wide);
  // Wide dense: scatter path at the same width.
  const dense = [];
  for (let r = 0; r < 20; r++) {
    const row = Object.create(null);
    for (let i = 0; i < 320; i++) row['col' + i] = r * 1000 + i;
    dense.push(row);
  }
  cases.push(dense);
}
// Deep chain, 30 levels.
{
  let cur = { leaf: 'end, "quoted"' };
  for (let d = 29; d >= 0; d--) cur = { ['lvl' + d]: cur, side: d };
  cases.push([cur, { lvl0: { lvl1: { leaf: null } } }]);
}

const here = dirname(fileURLToPath(import.meta.url));
let diffs = 0;
for (let c = 0; c < cases.length; c++) {
  const rows = cases[c];
  const inDir = mkdtempSync(join(tmpdir(), 'flat-in-'));
  const outDir = mkdtempSync(join(tmpdir(), 'flat-out-'));
  writeFileSync(join(inDir, 'case.in'), serialize(rows));
  const res = spawnSync(process.execPath, [join(here, 'main.ts')], {
    env: { ...process.env, MAKEFUN_INPUT_DIR: inDir, MAKEFUN_OUTPUT_DIR: outDir },
    encoding: 'utf8',
  });
  if (res.status !== 0) {
    console.log('case', c, 'FAILED to run:', res.stderr);
    diffs++;
  } else {
    const got = readFileSync(join(outDir, 'case.out'));
    const want = Buffer.from(naive(rows), 'utf8');
    if (!got.equals(want)) {
      console.log('case', c, 'DIFF got', got.length, 'want', want.length, 'rows', rows.length);
      diffs++;
    }
  }
  rmSync(inDir, { recursive: true, force: true });
  rmSync(outDir, { recursive: true, force: true });
}
console.log(cases.length + ' cases, ' + diffs + ' diffs');
process.exit(diffs === 0 ? 0 : 1);
