// diff-speed-01 entry (@anspeldam): a faster drop-in for makefun-diff 1.0.0.
//
// run(input) returns make.fun's patch of { old, new } exactly as makefun-diff 1.0.0's
// diffPatch does (the rule in its header): lines are cut after every "\n" (a "\r" is part
// of its line, a last line with no "\n" is a line too, two lines equal only when their code
// units are, "\n" or its absence included); the common prefix of lines is kept, then the
// common suffix of what is left; between them Myers's greedy search keeps, on each diagonal
// k = x - y at each edit count d, the path reaching furthest into the old text — from the
// deletion predecessor (d-1, k-1) one old line further, or the insertion predecessor
// (d-1, k+1) at the same old position, whichever pre-snake old position is larger, the
// deletion's when both reach one point; a move past either text's end is no candidate; no
// diagonal is pruned; from the chosen point every line equal in both texts is kept as far
// as it goes (the snake); the first path to reach both ends is the edit script. The patch
// is the header line, then each hunk ("@ os ol ns nl" and one line per covered line, "="
// kept, "-" deleted, "+" inserted, a change run's deletions before its insertions, up to 3
// kept lines of context, runs at most 6 kept lines apart sharing a hunk, a line with no
// trailing newline written with one and followed by a "%" line).
//
// Speed: lines are interned to integer ids once per case (nothing is cached between
// cases), so every comparison in the search is an integer compare; the search stores the
// furthest old position of every (d, diagonal) cell in Int32Array rows instead of path
// objects, and the script is recovered by backtracking those rows with the same choice
// rule. No dependencies.

const KEEP = 0;
const DELETE = 1;
const INSERT = 2;
const OPS = ['=', '-', '+'];
const CONTEXT = 3;

/** A text's lines, each with its "\n" (the last one without, when the text does not end in one). */
function tokenize(text) {
  const lines = [];
  const len = text.length;
  let start = 0;
  while (start < len) {
    const nl = text.indexOf('\n', start);
    if (nl === -1) {
      lines.push(text.slice(start));
      break;
    }
    lines.push(text.slice(start, nl + 1));
    start = nl + 1;
  }
  return lines;
}

/** The lines of both texts as integer ids (equal lines, same id), with the line strings kept for the patch. */
function intern(oldLines, newLines) {
  const ids = new Map();
  const a = new Int32Array(oldLines.length);
  const b = new Int32Array(newLines.length);
  for (let i = 0; i < oldLines.length; i++) {
    const line = oldLines[i];
    let id = ids.get(line);
    if (id === undefined) {
      id = ids.size;
      ids.set(line, id);
    }
    a[i] = id;
  }
  for (let i = 0; i < newLines.length; i++) {
    const line = newLines[i];
    let id = ids.get(line);
    if (id === undefined) {
      id = ids.size;
      ids.set(line, id);
    }
    b[i] = id;
  }
  return { a, b };
}

/**
 * The edit runs of the middle slices A[aOff, aOff+aLen) into B[bOff, bOff+bLen):
 * an array of [kind, count] in order, kind one of KEEP/DELETE/INSERT, consecutive
 * runs of one kind merged. The header's rule, on integer line ids.
 */
function editRuns(A, aOff, aLen, B, bOff, bLen) {
  // rows[d] holds, per diagonal k = -d, -d+2, ..., d (slot j = (k + d) / 2), the furthest
  // old position (old lines consumed) a path of d edits reaches on k after its snake,
  // or -1 when no path of d edits reaches k.
  const rows = [];
  let x = 0;
  let y = 0;
  while (x < aLen && y < bLen && A[aOff + x] === B[bOff + y]) {
    x++;
    y++;
  }
  const row0 = new Int32Array(1);
  row0[0] = x;
  rows.push(row0);
  let termD = -1;
  let termJ = -1;
  if (x >= aLen && y >= bLen) {
    termD = 0;
    termJ = 0;
  }
  const maxD = aLen + bLen;
  for (let d = 1; d <= maxD && termD < 0; d++) {
    const prev = rows[d - 1];
    const row = new Int32Array(d + 1).fill(-1);
    rows.push(row);
    for (let j = 0; j <= d; j++) {
      const k = 2 * j - d;
      const delX = j > 0 ? prev[j - 1] : -1;
      const insX = j < d ? prev[j] : -1;
      const canDel = delX >= 0 && delX < aLen;
      const canIns = insX >= 0 && insX - k <= bLen;
      let x0;
      if (canDel && (!canIns || delX + 1 >= insX)) x0 = delX + 1;
      else if (canIns) x0 = insX;
      else continue;
      let cx = x0;
      let cy = x0 - k;
      while (cx < aLen && cy < bLen && A[aOff + cx] === B[bOff + cy]) {
        cx++;
        cy++;
      }
      row[j] = cx;
      if (cx >= aLen && cy >= bLen) {
        termD = d;
        termJ = j;
        break;
      }
    }
  }
  if (termD < 0) throw new Error('makefun-diff: the search ended without reaching both ends');
  // Backtrack the rows with the same choice rule, collecting the steps in reverse.
  const rev = [];
  let d = termD;
  let j = termJ;
  x = rows[d][j];
  while (d > 0) {
    const k = 2 * j - d;
    const prev = rows[d - 1];
    const delX = j > 0 ? prev[j - 1] : -1;
    const insX = j < d ? prev[j] : -1;
    const canDel = delX >= 0 && delX < aLen;
    const canIns = insX >= 0 && insX - k <= bLen;
    if (canDel && (!canIns || delX + 1 >= insX)) {
      const x0 = delX + 1;
      if (x > x0) rev.push([KEEP, x - x0]);
      rev.push([DELETE, 1]);
      x = delX;
      j = j - 1;
    } else {
      const x0 = insX;
      if (x > x0) rev.push([KEEP, x - x0]);
      rev.push([INSERT, 1]);
      x = insX;
    }
    d--;
  }
  if (x > 0) rev.push([KEEP, x]);
  rev.reverse();
  const runs = [];
  for (const r of rev) {
    const last = runs[runs.length - 1];
    if (last !== undefined && last[0] === r[0]) last[1] += r[1];
    else runs.push([r[0], r[1]]);
  }
  return runs;
}

/** A line as the patch writes it: its op, the line, and "%" on a line of its own when it had no newline. */
function written(op, line) {
  return line.endsWith('\n') ? op + line : op + line + '\n%\n';
}

/** makefun-diff 1.0.0's answer for one case's input { old, new }: the patch, as one string. */
export function run(input) {
  if (input === null || typeof input !== 'object' || typeof input.old !== 'string' || typeof input.new !== 'string') {
    throw new TypeError('makefun-diff: the input is { old, new }, two strings');
  }
  const oldLines = tokenize(input.old);
  const newLines = tokenize(input.new);
  const n = oldLines.length;
  const m = newLines.length;
  const { a, b } = intern(oldLines, newLines);
  // The common prefix, then the common suffix of what is left.
  let prefix = 0;
  while (prefix < n && prefix < m && a[prefix] === b[prefix]) prefix++;
  let suffix = 0;
  while (suffix < n - prefix && suffix < m - prefix && a[n - 1 - suffix] === b[m - 1 - suffix]) suffix++;
  const runs = [];
  if (prefix > 0) runs.push([KEEP, prefix]);
  const mid = editRuns(a, prefix, n - suffix - prefix, b, prefix, m - suffix - prefix);
  for (const r of mid) runs.push(r);
  if (suffix > 0) runs.push([KEEP, suffix]);

  // The change runs: each a stretch of deletions and insertions between two kept lines.
  const changes = [];
  let o = 0;
  let p = 0;
  let deleted = 0;
  let inserted = 0;
  for (const r of runs) {
    const kind = r[0];
    const count = r[1];
    if (kind === KEEP) {
      o += count;
      p += count;
      continue;
    }
    let c = changes[changes.length - 1];
    if (c === undefined || c.o + c.dels !== o || c.p + c.ins !== p) {
      c = { o, p, dels: 0, ins: 0 };
      changes.push(c);
    }
    if (kind === DELETE) {
      c.dels += count;
      o += count;
      deleted += count;
    } else {
      c.ins += count;
      p += count;
      inserted += count;
    }
  }

  // The hunks: change runs at most 2 * CONTEXT kept lines apart share one.
  const hunks = [];
  for (const c of changes) {
    const h = hunks[hunks.length - 1];
    const prev = h === undefined ? undefined : h[h.length - 1];
    if (prev !== undefined && c.o - (prev.o + prev.dels) <= 2 * CONTEXT) h.push(c);
    else hunks.push([c]);
  }
  const out = [`makefun-diff/1 old=${n} new=${m} hunks=${hunks.length} deleted=${deleted} inserted=${inserted}\n`];
  for (const h of hunks) {
    const first = h[0];
    const last = h[h.length - 1];
    const oldStart = Math.max(0, first.o - CONTEXT);
    const newStart = first.p - (first.o - oldStart);
    const after = Math.min(CONTEXT, n - (last.o + last.dels));
    const oldEnd = last.o + last.dels + after;
    const newEnd = last.p + last.ins + after;
    out.push(`@ ${oldStart + 1} ${oldEnd - oldStart} ${newStart + 1} ${newEnd - newStart}\n`);
    let at = oldStart;
    for (const c of h) {
      for (; at < c.o; at++) out.push(written(OPS[KEEP], oldLines[at]));
      for (let i = 0; i < c.dels; i++) out.push(written(OPS[DELETE], oldLines[c.o + i]));
      for (let i = 0; i < c.ins; i++) out.push(written(OPS[INSERT], newLines[c.p + i]));
      at = c.o + c.dels;
    }
    for (; at < oldEnd; at++) out.push(written(OPS[KEEP], oldLines[at]));
  }
  return out.join('');
}
