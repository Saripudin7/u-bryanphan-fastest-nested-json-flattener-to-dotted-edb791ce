// SPDX-License-Identifier: MIT
// Flatten a JSON array of nested objects into dotted-column CSV.
//
// Strategy: JSON.parse once, then walk each row against a trie of key
// paths. A trie node is created the first time a path is seen and caches
// that path's dotted column name and column id, so repeated rows never
// rebuild or re-hash dotted names; a dotted key ("a.b") and the nested
// path a -> b resolve to the same column id through the name map.
// Each row is kept as a flat [columnId, cell, columnId, cell, ...] list
// of already-escaped cells. Finally the column names are sorted with
// JavaScript's default string order. A row is normally scattered into a
// sparse array at its sorted positions and joined, which writes empty
// cells for missing fields for free; on a very wide, sparse table the
// row's cells are sorted by position instead and the empty runs between
// them are written as repeated commas, so the work follows the number
// of cells rather than the number of columns. Output is written in
// pieces as it is built.
import { readFileSync, readdirSync, openSync, writeSync, closeSync } from 'node:fs';

const inDir = process.env.MAKEFUN_INPUT_DIR || '/input';
const outDir = process.env.MAKEFUN_OUTPUT_DIR || '/output';
const name = readdirSync(inDir)[0];
const rows = JSON.parse(readFileSync(inDir + '/' + name, 'utf8'));

// Quote a field exactly when it holds a comma, a double quote, an LF or
// a CR, doubling any double quotes inside it.
const NEEDS_QUOTES = /[",\n\r]/;
function escapeCell(s) {
  return NEEDS_QUOTES.test(s) ? '"' + s.replaceAll('"', '""') + '"' : s;
}

const cols = []; // column id -> dotted name, in first-seen order
const colIdByName = Object.create(null); // dotted name -> column id
// Trie node: c = children by key, col = column id once this path is a
// leaf (-1 until then), path = dotted name of this path.
const root = { c: Object.create(null), col: -1, path: '' };

function assignCol(node) {
  let col = colIdByName[node.path];
  if (col === undefined) {
    col = cols.length;
    colIdByName[node.path] = col;
    cols.push(node.path);
  }
  node.col = col;
}

function walk(obj, node, out) {
  for (const key in obj) {
    const v = obj[key];
    let child = node.c[key];
    if (child === undefined) {
      child = {
        c: Object.create(null),
        col: -1,
        path: node.path === '' ? key : node.path + '.' + key,
      };
      node.c[key] = child;
    }
    const t = typeof v;
    if (t === 'object') {
      if (v === null) {
        if (child.col < 0) assignCol(child);
        out.push(child.col, '');
      } else if (Array.isArray(v)) {
        if (child.col < 0) assignCol(child);
        out.push(child.col, escapeCell(JSON.stringify(v)));
      } else {
        walk(v, child, out); // nested plain object: flatten, no cell
      }
    } else if (t === 'string') {
      if (child.col < 0) assignCol(child);
      out.push(child.col, escapeCell(v));
    } else if (t === 'number') {
      if (child.col < 0) assignCol(child);
      out.push(child.col, String(v));
    } else {
      if (child.col < 0) assignCol(child);
      out.push(child.col, v ? 'true' : 'false');
    }
  }
}

const flatRows = new Array(rows.length);
for (let r = 0; r < rows.length; r++) {
  const out = [];
  walk(rows[r], root, out);
  flatRows[r] = out;
}

// Header order is the default (UTF-16 code unit) string sort.
const sorted = cols.slice().sort();
const posByName = Object.create(null);
for (let i = 0; i < sorted.length; i++) posByName[sorted[i]] = i;
const posOfCol = new Array(cols.length);
for (let i = 0; i < cols.length; i++) posOfCol[i] = posByName[cols[i]];

const header = new Array(sorted.length);
for (let i = 0; i < sorted.length; i++) header[i] = escapeCell(sorted[i]);

const ncols = cols.length;
const fd = openSync(outDir + '/' + name.replace(/\.in$/, '.out'), 'w');
let buf = header.join(',') + '\n';
for (let r = 0; r < rows.length; r++) {
  const flat = flatRows[r];
  if (ncols >= 256 && ncols > flat.length * 4) {
    // Wide and sparse (flat.length is twice the cell count): sort the
    // cells by column position and fill the gaps with commas.
    const pairs = new Array(flat.length / 2);
    for (let i = 0, j = 0; i < flat.length; i += 2, j++) {
      pairs[j] = [posOfCol[flat[i]], flat[i + 1]];
    }
    pairs.sort((a, b) => a[0] - b[0]);
    if (pairs.length === 0) {
      buf += ','.repeat(ncols - 1) + '\n';
    } else {
      let line = ','.repeat(pairs[0][0]) + pairs[0][1];
      for (let j = 1; j < pairs.length; j++) {
        line += ','.repeat(pairs[j][0] - pairs[j - 1][0]) + pairs[j][1];
      }
      buf += line + ','.repeat(ncols - 1 - pairs[pairs.length - 1][0]) + '\n';
    }
  } else {
    const cells = new Array(ncols);
    for (let i = 0; i < flat.length; i += 2) cells[posOfCol[flat[i]]] = flat[i + 1];
    buf += cells.join(',') + '\n';
  }
  if (buf.length >= 65536) {
    writeSync(fd, buf);
    buf = '';
  }
}
if (buf !== '') writeSync(fd, buf);
closeSync(fd);
