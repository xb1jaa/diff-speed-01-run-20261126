// diff-speed-01-run-20261126: a faster drop-in for makefun-diff 1.0.0.
//
// run(input) returns makefun-diff 1.0.0's patch of { old, new }, byte for byte:
// the same lines, the same Myers greedy search (the deletion wins ties, no
// edge-diagonal pruning, every run of equal lines followed to its end, the
// first path to reach both ends wins), the same hunks and the same header.
// It is faster because the search runs on line ids, one hash per line and
// integer compares after that, over typed arrays, with no object per step,
// and the patch is built from the same runs the reference builds.
//
// Lines. A text is cut after every "\n" (the only separator; a "\r" is part
// of its line), and a last line with no "\n" is a line too. Two lines are
// equal only when they are the same code units, newline or its absence
// included. Interning keeps that: a line's id is its content's id, and a
// last line with no newline gets the negated id, so it can only ever match
// the other text's last line with the same content and no newline.
//
// The edit script. The common prefix of lines is kept, then the common
// suffix of the lines left. Between them, Myers's greedy search from the
// first lines: for d = 0, 1, 2, ... edits and each diagonal k = x - y from
// -d to d in steps of 2 (x old lines and y new lines consumed), the furthest
// point a path of d edits reaches on k is either one old line past the
// furthest (d-1)-point on diagonal k - 1 (a deletion) or one new line past
// the furthest (d-1)-point on diagonal k + 1 (an insertion), whichever lies
// further into the old text, and the deletion when both reach the same
// point; a move past the end of either text is no candidate. From that
// point the path keeps every line equal in both texts as far as it can.
// The first path to reach the ends of both texts is the edit script.
//
// The search keeps every level's furthest-x array (the trace) and walks it
// back from the end, re-deciding each step with the same rule, which gives
// the same script the forward search found: the same furthest points, the
// same tie-break, the same first path to both ends.
//
// The patch. A first line "makefun-diff/1 old=<N> new=<M> hunks=<H>
// deleted=<D> inserted=<I>" (the texts' line counts, the hunks and the
// deleted and inserted lines), then each hunk: a line "@ <os> <ol> <ns>
// <nl>", where os is one more than the old lines before the hunk and ol the
// old lines it covers (ns and nl the same in the new text), then one line
// per line it covers: "=" and the line for a kept line, "-" for a deleted
// one, "+" for an inserted one. Each run of changes between two kept lines
// lists its deletions, then its insertions. A hunk holds every change run
// with up to 3 kept lines before and after it, and two runs with at most 6
// kept lines between them share a hunk, every kept line between them shown.
// A line that ends its file without a newline is written with one and
// followed by a line "%". Identical texts are the first line alone.

/** The patch's first word. */
const FORMAT = 'makefun-diff/1';

/** The kept lines a hunk shows before and after each change run. */
const CONTEXT = 3;

/** The op of a kept, a deleted and an inserted line, as the patch writes them. */
const KEEP = 0;
const DELETE = 1;
const INSERT = 2;

/** The line count of a text, without splitting it. */
function lineCount(text) {
  if (text === '') return 0;
  let n = 0;
  let at = -1;
  for (;;) {
    at = text.indexOf('\n', at + 1);
    if (at === -1) break;
    n++;
  }
  if (!text.endsWith('\n')) n++;
  return n;
}

/**
 * A text's lines: the split parts, an id per line from the shared intern
 * table, the line count, and whether the last line ends without a newline.
 * The id of a bare last line is the negated content id, so it matches only
 * the other text's bare last line of the same content.
 */
function tokenize(text, intern) {
  const parts = text.split('\n');
  const last = parts.length - 1;
  const bare = parts[last] !== '';
  const count = bare ? parts.length : last;
  const ids = new Int32Array(count);
  for (let i = 0; i < count; i++) {
    let id = intern.get(parts[i]);
    if (id === undefined) {
      id = intern.size;
      intern.set(parts[i], id);
    }
    ids[i] = bare && i === count - 1 ? ~id : id;
  }
  return { parts, ids, count, bare };
}

/**
 * The runs of the edit script of a into b, in order, pushed onto `runs`.
 * a and b are the middle line-id arrays (their first lines differ, or one
 * is empty). Runs are { kind, count } with kind KEEP, DELETE or INSERT.
 */
function pushMyersRuns(a, b, runs) {
  const N = a.length;
  const M = b.length;
  // The trace: trace[d] is the furthest-x array of level d, indexed by
  // diagonal + d, -1 where a diagonal was unreachable. Level 0 is [0]: the
  // first lines differ (the common prefix was trimmed), so its snake runs
  // no lines.
  const trace = [new Int32Array(1)];
  let prev = trace[0];
  let D = 0;
  let done = false;
  for (let d = 1; d <= N + M && !done; d++) {
    const cur = new Int32Array(2 * d + 1);
    // k = -d: the insertion only, from level d-1's diagonal -(d-1) at
    // prev[0]; there is no diagonal -d-1 to delete from.
    {
      const qv = prev[0];
      if (qv >= 0 && qv + d - 1 < M) {
        let x = qv;
        let y = x + d;
        while (x < N && y < M && a[x] === b[y]) {
          x++;
          y++;
        }
        cur[0] = x;
        if (x === N && y === M) {
          D = d;
          done = true;
        }
      } else {
        cur[0] = -1;
      }
    }
    if (!done) {
      for (let k = -d + 2, j = 2; k <= d - 2; k += 2, j += 2) {
        // The deletion's path is level d-1's diagonal k-1, at prev[j-2];
        // the insertion's is diagonal k+1, at prev[j]. Either may be -1
        // (unreachable), which is no candidate.
        const pv = prev[j - 2];
        const qv = prev[j];
        let delX = -1;
        let insX = -1;
        if (pv >= 0 && pv < N) delX = pv + 1;
        if (qv >= 0 && qv - (k + 1) < M) insX = qv;
        if (delX < 0 && insX < 0) {
          cur[j] = -1;
          continue;
        }
        // The candidate further into the old text, the deletion on a tie.
        let x = delX >= insX ? delX : insX;
        let y = x - k;
        // Follow every run of lines equal in both as far as it goes.
        while (x < N && y < M && a[x] === b[y]) {
          x++;
          y++;
        }
        cur[j] = x;
        if (x === N && y === M) {
          D = d;
          done = true;
          break;
        }
      }
    }
    if (!done) {
      // k = d: the deletion only, from level d-1's diagonal d-1 at
      // prev[2d-2]; there is no diagonal d+1 to insert from.
      const pv = prev[2 * d - 2];
      if (pv >= 0 && pv < N) {
        let x = pv + 1;
        let y = x - d;
        while (x < N && y < M && a[x] === b[y]) {
          x++;
          y++;
        }
        cur[2 * d] = x;
        if (x === N && y === M) {
          D = d;
          done = true;
        }
      } else {
        cur[2 * d] = -1;
      }
    }
    if (!done) {
      trace.push(cur);
      prev = cur;
    }
  }
  if (!done) throw new Error('makefun-diff: the search ended without reaching both ends');

  // Walk the trace back from (D, N, M), re-deciding each step with the same
  // rule, and collect the ops in reverse.
  const rev = [];
  let x = N;
  let y = M;
  for (let d = D; d >= 1; d--) {
    const level = trace[d - 1];
    const k = x - y;
    const pv = level[k + d - 2];
    const qv = level[k + d];
    let delX = -1;
    let insX = -1;
    if (pv !== undefined && pv >= 0 && pv < N) delX = pv + 1;
    if (qv !== undefined && qv >= 0 && qv - (k + 1) < M) insX = qv;
    const isDel = delX >= insX;
    const xEdit = isDel ? delX : insX;
    const yEdit = xEdit - k;
    // Undo the snake: the lines it consumed were equal in both.
    while (x > xEdit) {
      rev.push(KEEP);
      x--;
      y--;
    }
    if (isDel) {
      rev.push(DELETE);
      x = xEdit - 1;
    } else {
      rev.push(INSERT);
      y = yEdit - 1;
    }
  }
  while (x > 0) {
    rev.push(KEEP);
    x--;
    y--;
  }

  // The ops in reverse become forward runs of one kind.
  let kind = -1;
  let count = 0;
  for (let i = rev.length - 1; i >= 0; i--) {
    const op = rev[i];
    if (op === kind) {
      count++;
    } else {
      if (count > 0) runs.push({ kind, count });
      kind = op;
      count = 1;
    }
  }
  if (count > 0) runs.push({ kind, count });
}

/** A line as the patch writes it: its op, the line, a newline, and "%" on a line of its own when it had none. */
function written(op, t, idx) {
  const s = t.parts[idx];
  return t.bare && idx === t.count - 1 ? op + s + '\n%\n' : op + s + '\n';
}

/** The patch of the two tokenized texts, from the runs in order. */
function buildPatch(A, B, n, m, runs) {
  // The change runs: each a stretch of deletions and insertions between two
  // kept lines, at old line o and new line p.
  const changes = [];
  let o = 0;
  let p = 0;
  let deleted = 0;
  let inserted = 0;
  for (let i = 0; i < runs.length; i++) {
    const r = runs[i];
    if (r.kind === KEEP) {
      o += r.count;
      p += r.count;
      continue;
    }
    let c = changes.length > 0 ? changes[changes.length - 1] : undefined;
    if (c === undefined || c.o + c.dels !== o || c.p + c.ins !== p) {
      c = { o, p, dels: 0, ins: 0 };
      changes.push(c);
    }
    if (r.kind === DELETE) {
      c.dels += r.count;
      o += r.count;
      deleted += r.count;
    } else {
      c.ins += r.count;
      p += r.count;
      inserted += r.count;
    }
  }

  // The hunks: change runs at most 2 * CONTEXT kept lines apart share one.
  const hunks = [];
  for (let i = 0; i < changes.length; i++) {
    const c = changes[i];
    const h = hunks.length > 0 ? hunks[hunks.length - 1] : undefined;
    const prev = h !== undefined ? h[h.length - 1] : undefined;
    if (prev !== undefined && c.o - (prev.o + prev.dels) <= 2 * CONTEXT) h.push(c);
    else hunks.push([c]);
  }

  const out = [`${FORMAT} old=${n} new=${m} hunks=${hunks.length} deleted=${deleted} inserted=${inserted}\n`];
  for (let hi = 0; hi < hunks.length; hi++) {
    const h = hunks[hi];
    const first = h[0];
    const last = h[h.length - 1];
    const oldStart = Math.max(0, first.o - CONTEXT);
    const newStart = first.p - (first.o - oldStart);
    const after = Math.min(CONTEXT, n - (last.o + last.dels));
    const oldEnd = last.o + last.dels + after;
    const newEnd = last.p + last.ins + after;
    out.push(`@ ${oldStart + 1} ${oldEnd - oldStart} ${newStart + 1} ${newEnd - newStart}\n`);
    let at = oldStart;
    for (let ci = 0; ci < h.length; ci++) {
      const c = h[ci];
      for (; at < c.o; at++) out.push(written('=', A, at));
      for (let i = 0; i < c.dels; i++) out.push(written('-', A, c.o + i));
      for (let i = 0; i < c.ins; i++) out.push(written('+', B, c.p + i));
      at = c.o + c.dels;
    }
    for (; at < oldEnd; at++) out.push(written('=', A, at));
  }
  return out.join('');
}

/** makefun-diff 1.0.0's answer for one case's input. */
export function run(input) {
  if (input === null || typeof input !== 'object' || typeof input.old !== 'string' || typeof input.new !== 'string') {
    throw new TypeError('makefun-diff: the input is { old, new }, two strings');
  }
  const oldText = input.old;
  const newText = input.new;
  if (oldText === newText) {
    const n = lineCount(oldText);
    return `${FORMAT} old=${n} new=${n} hunks=0 deleted=0 inserted=0\n`;
  }
  const intern = new Map();
  const A = tokenize(oldText, intern);
  const B = tokenize(newText, intern);
  const n = A.count;
  const m = B.count;
  // The common prefix, then the common suffix of what is left.
  const aIds = A.ids;
  const bIds = B.ids;
  let prefix = 0;
  while (prefix < n && prefix < m && aIds[prefix] === bIds[prefix]) prefix++;
  let suffix = 0;
  while (suffix < n - prefix && suffix < m - prefix && aIds[n - 1 - suffix] === bIds[m - 1 - suffix]) suffix++;
  const N = n - prefix - suffix;
  const M = m - prefix - suffix;
  const a = aIds.subarray(prefix, prefix + N);
  const b = bIds.subarray(prefix, prefix + M);
  const runs = [];
  if (prefix > 0) runs.push({ kind: KEEP, count: prefix });
  if (N === 0) {
    if (M > 0) runs.push({ kind: INSERT, count: M });
  } else if (M === 0) {
    runs.push({ kind: DELETE, count: N });
  } else {
    pushMyersRuns(a, b, runs);
  }
  if (suffix > 0) runs.push({ kind: KEEP, count: suffix });
  return buildPatch(A, B, n, m, runs);
}
