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
// Speed: each text is tokenized and its lines interned to integer ids in one pass (nothing
// is cached between cases), so every comparison in the search is an integer compare; the
// search stores the furthest old position of every (d, diagonal) cell in one triangular
// typed array instead of path objects — Uint16 when the old slice fits (a stored value is
// an old position plus one), Int32 otherwise — walks the slices through subarray views,
// carries each slot's deletion predecessor over from the previous slot's insertion
// predecessor, and tracks the diagonal bounds incrementally; the script is recovered by
// backtracking that table with the same choice rule. No dependencies.

const KEEP = 0;
const DELETE = 1;
const INSERT = 2;
const OPS = ['=', '-', '+'];
const CONTEXT = 3;

/** Tokenize one text (lines cut after every "\n", the last one without when the text does not
 *  end in one) and intern its lines in the same pass: lines collects the line strings (the
 *  patch writes them), arr their ids (equal lines, same id). */
function tokenizeIntern(text, lines, arr, ids) {
  const len = text.length;
  let start = 0;
  while (start < len) {
    const nl = text.indexOf('\n', start);
    let line;
    if (nl === -1) {
      line = text.slice(start);
      lines.push(line);
      let id = ids.get(line);
      if (id === undefined) { id = ids.size; ids.set(line, id); }
      arr.push(id);
      break;
    }
    line = text.slice(start, nl + 1);
    lines.push(line);
    let id = ids.get(line);
    if (id === undefined) { id = ids.size; ids.set(line, id); }
    arr.push(id);
    start = nl + 1;
  }
}

/**
 * The edit runs of the middle slices A[aOff, aOff+aLen) into B[bOff, bOff+bLen):
 * an array of [kind, count] in order, kind one of KEEP/DELETE/INSERT, consecutive
 * runs of one kind merged. The header's rule, on integer line ids.
 *
 * The search's table lives in one typed array, triangular: the cell for edit count d
 * and diagonal k = -d, -d+2, ..., d (slot j = (k + d) / 2) is at d(d+1)/2 + j and
 * holds one more than the furthest old position (old lines consumed) a path of d
 * edits reaches on k after its snake; 0 means no path of d edits reaches k. The
 * buffer grows by doubling; a fresh buffer is all zeros, so unwritten cells read
 * as unreachable with no clearing pass.
 */
function editRuns(A, aOff, aLen, B, bOff, bLen) {
  const Av = A.subarray(aOff, aOff + aLen);
  const Bv = B.subarray(bOff, bOff + bLen);
  let cap = 1 << 18;
  const Buf = aLen <= 65533 ? Uint16Array : Int32Array;
  let buf = new Buf(cap);
  let x = 0;
  let y = 0;
  while (x < aLen && y < bLen && Av[x] === Bv[y]) {
    x++;
    y++;
  }
  buf[0] = x + 1;
  let termD = -1;
  let termJ = -1;
  if (x >= aLen && y >= bLen) {
    termD = 0;
    termJ = 0;
  }
  const maxD = aLen + bLen;
  for (let d = 1; d <= maxD && termD < 0; d++) {
    const rowStart = (d * (d + 1)) / 2;
    if (rowStart + d + 1 > cap) {
      let next = cap * 2;
      while (rowStart + d + 1 > next) next *= 2;
      const grown = new Buf(next);
      grown.set(buf);
      buf = grown;
      cap = next;
    }
    const prevStart = ((d - 1) * d) / 2;
    // Slot j = 0 (diagonal -d): only the insertion predecessor (d-1, -d+1) exists.
    {
      const sIns = buf[prevStart];
      if (sIns > 0 && sIns <= bLen - d + 1) {
        let cx = sIns - 1;
        const limit = aLen < bLen - d ? aLen : bLen - d;
        while (cx < limit && Av[cx] === Bv[cx + d]) cx++;
        buf[rowStart] = cx + 1;
        if (cx >= aLen && cx + d >= bLen) {
          termD = d;
          termJ = 0;
          break;
        }
      }
    }
    // Slots 1..d-1: both predecessors. sDel carries over: this slot's deletion
    // predecessor is the previous slot's insertion predecessor (buf[prevStart + j - 1]);
    // bound = bLen + k walks with k, two per slot.
    let sDel = buf[prevStart];
    let q = prevStart + 1;
    let r = rowStart + 1;
    let k = 2 - d;
    let bound = bLen + k;
    for (let j = 1; j < d; j++, q++, r++, k += 2, bound += 2) {
      const sIns = buf[q];
      const xi = sIns - 1;
      let cx;
      if (sDel > 0 && sDel <= aLen) {
        cx = sIns > 0 && sIns <= bound + 1 && xi > sDel ? xi : sDel;
      } else if (sIns > 0 && sIns <= bound + 1) {
        cx = xi;
      } else {
        sDel = sIns;
        continue;
      }
      sDel = sIns;
      const limit = aLen < bound ? aLen : bound;
      while (cx < limit && Av[cx] === Bv[cx - k]) cx++;
      buf[r] = cx + 1;
      if (cx >= aLen && cx - k >= bLen) {
        termD = d;
        termJ = j;
        break;
      }
    }
    if (termD >= 0) break;
    // Slot j = d (diagonal d): only the deletion predecessor (d-1, d-1) exists.
    {
      const sDel = buf[prevStart + d - 1];
      if (sDel > 0 && sDel <= aLen) {
        let cx = sDel;
        const limit = aLen < bLen + d ? aLen : bLen + d;
        while (cx < limit && Av[cx] === Bv[cx - d]) cx++;
        buf[rowStart + d] = cx + 1;
        if (cx >= aLen && cx - d >= bLen) {
          termD = d;
          termJ = d;
          break;
        }
      }
    }
  }
  if (termD < 0) throw new Error('makefun-diff: the search ended without reaching both ends');
  // Backtrack the table with the same choice rule, collecting the steps in reverse.
  const rev = [];
  let d = termD;
  let j = termJ;
  x = buf[(d * (d + 1)) / 2 + j] - 1;
  while (d > 0) {
    const k = 2 * j - d;
    const prevStart = ((d - 1) * d) / 2;
    const sDel = j > 0 ? buf[prevStart + j - 1] : 0;
    const sIns = j < d ? buf[prevStart + j] : 0;
    const canDel = sDel > 0 && sDel <= aLen;
    const canIns = sIns > 0 && sIns <= bLen + k + 1;
    if (canDel && (!canIns || sDel + 1 >= sIns)) {
      if (x > sDel) rev.push([KEEP, x - sDel]);
      rev.push([DELETE, 1]);
      x = sDel - 1;
      j = j - 1;
    } else {
      const x0 = sIns - 1;
      if (x > x0) rev.push([KEEP, x - x0]);
      rev.push([INSERT, 1]);
      x = x0;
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
  const ids = new Map();
  const oldLines = [];
  const newLines = [];
  const aArr = [];
  const bArr = [];
  tokenizeIntern(input.old, oldLines, aArr, ids);
  tokenizeIntern(input.new, newLines, bArr, ids);
  const n = oldLines.length;
  const m = newLines.length;
  const a = Int32Array.from(aArr);
  const b = Int32Array.from(bArr);
  const count = ids.size;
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
  // A line's written form depends only on its op and its text, so cache it per line id:
  // lines repeat through a text, and the patch writes many of them more than once.
  const wKeep = new Array(count);
  const wDel = new Array(count);
  const wIns = new Array(count);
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
      for (; at < c.o; at++) {
        const id = a[at];
        let s = wKeep[id];
        if (s === undefined) s = wKeep[id] = written(OPS[KEEP], oldLines[at]);
        out.push(s);
      }
      for (let i = 0; i < c.dels; i++) {
        const id = a[c.o + i];
        let s = wDel[id];
        if (s === undefined) s = wDel[id] = written(OPS[DELETE], oldLines[c.o + i]);
        out.push(s);
      }
      for (let i = 0; i < c.ins; i++) {
        const id = b[c.p + i];
        let s = wIns[id];
        if (s === undefined) s = wIns[id] = written(OPS[INSERT], newLines[c.p + i]);
        out.push(s);
      }
      at = c.o + c.dels;
    }
    for (; at < oldEnd; at++) {
      const id = a[at];
      let s = wKeep[id];
      if (s === undefined) s = wKeep[id] = written(OPS[KEEP], oldLines[at]);
      out.push(s);
    }
  }
  return out.join('');
}
