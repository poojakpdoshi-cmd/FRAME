/**
 * The paper edit on the timeline: the `story` op's labels, anchored to the source words so they survive later cuts,
 * and the sentence table an agent labels from (any language: the agent reads the words, FRAME keeps the labels).
 *
 *   story problem-solution 1=hook 2-3=problem 4=reveal 7=cut 9=cta
 *
 * Sentence numbers are those of `inspect sentences` on the cut at the time of the op. `cut` removes the sentence.
 * Relabelling a sentence replaces its label; the other labels stay.
 */
import { FrameError, type Timeline, type TlWord, type Word } from '../../core/src/index.ts';
import { sentenceSpans } from '../../story/src/story-read.ts';
import { isRole, ROLES, type StoryRole } from '../../story/src/roles.ts';
import { loadStructure } from '../../story/src/structures.ts';

export interface StoryLabel { src: string; s: number; e: number; role: string }
export interface StoredStory { structure?: string; labels: StoryLabel[] }

const r3 = (x: number) => Math.round(x * 1000) / 1000;

export function storedStory(tl: Timeline): StoredStory | undefined {
  const s = tl.meta?.story as StoredStory | undefined;
  return s && Array.isArray(s.labels) ? s : undefined;
}

const srcTime = (w: TlWord, tr: Record<string, Word[] | undefined>) => tr[w.src]?.[w.i]?.s ?? w.s;

/** Labels by current sentence number (1-based): a sentence takes the role that covers most of its words. */
export function labelsBySentence(words: TlWord[], tr: Record<string, Word[] | undefined>, stored: StoredStory | undefined): Record<number, StoryRole> {
  const out: Record<number, StoryRole> = {};
  if (!stored?.labels.length) return out;
  sentenceSpans(words).forEach(([a, b], j) => {
    const votes = new Map<string, number>();
    for (let k = a; k <= b; k++) {
      const w = words[k]!, t = srcTime(w, tr);
      const l = stored.labels.find((x) => x.src === w.src && t >= x.s - 0.01 && t <= x.e + 0.01);
      if (l) votes.set(l.role, (votes.get(l.role) ?? 0) + 1);
    }
    const best = [...votes].sort((p, q) => q[1] - p[1])[0];
    if (best && best[1] * 2 > b - a + 1 && isRole(best[0])) out[j + 1] = best[0];
  });
  return out;
}

/** "1=hook 2-3=problem 4,6=step" (keys) → sentence number → role or 'cut'. */
export function parseRoles(spec: Record<string, unknown>, count: number): Map<number, StoryRole | 'cut'> {
  const out = new Map<number, StoryRole | 'cut'>();
  for (const [key, val] of Object.entries(spec)) {
    const role = String(val).toLowerCase();
    if (role !== 'cut' && !isRole(role)) throw new FrameError('E_INPUT', `story: unknown role '${role}'`, `roles: ${ROLES.join(', ')}, or cut`);
    for (const part of key.split(',')) {
      const m = /^(\d+)(?:-(\d+))?$/.exec(part.trim());
      if (!m) throw new FrameError('E_INPUT', `story: '${part}' is not a sentence number or range`, 'e.g. 1=hook 2-3=problem');
      const a = Number(m[1]), b = Number(m[2] ?? m[1]);
      if (a < 1 || b > count || a > b) throw new FrameError('E_RANGE', `story: sentences ${part} are not in 1-${count}`, 'see inspect what:"sentences"');
      for (let n = a; n <= b; n++) out.set(n, role as StoryRole | 'cut');
    }
  }
  return out;
}

/** The op string's own syntax: `story <structure> 1=hook 2-3=problem` (numbers are not op keys elsewhere). */
export function parseStoryString(line: string): Record<string, unknown> {
  const toks = line.trim().split(/\s+/).slice(1);
  const o: Record<string, unknown> = { op: 'story' };
  const roles: Record<string, string> = {};
  for (const t of toks) {
    const eq = t.indexOf('=');
    if (eq < 0) { if (o.structure) throw new FrameError('E_INPUT', `story: unexpected '${t}'`, 'story <structure> 1=hook 2-3=problem'); o.structure = t; continue; }
    const k = t.slice(0, eq), v = t.slice(eq + 1);
    if (k === 'structure') o.structure = v; else roles[k] = v;
  }
  if (Object.keys(roles).length) o.roles = roles;
  return o;
}

/**
 * The stored ops for a `story` op on the cut so far: one op with every label anchored to source words (the old labels
 * of sentences not relabelled kept), then the cuts, last first so earlier times hold.
 */
export function expandStory(o: Record<string, unknown>, words: TlWord[], tr: Record<string, Word[] | undefined>, before: StoredStory | undefined): { ops: Record<string, unknown>[]; note: string } {
  const spans = sentenceSpans(words);
  if (!spans.length) throw new FrameError('E_NO_TRANSCRIPT', 'story: the cut has no words', 'transcribe the takes first');
  const structure = typeof o.structure === 'string' ? loadStructure(o.structure).id : before?.structure;
  const roles = parseRoles((o.roles as Record<string, unknown> | undefined) ?? {}, spans.length);
  const anchorsOf = (a: number, b: number, role: string): StoryLabel[] => {
    const out: StoryLabel[] = [];
    for (let k = a; k <= b; k++) {
      const w = words[k]!, sw = tr[w.src]?.[w.i];
      const s = sw?.s ?? w.s, e = sw?.e ?? w.e, last = out.at(-1);
      if (last && last.src === w.src && s >= last.s) last.e = r3(Math.max(last.e, e));
      else out.push({ src: w.src, s: r3(s), e: r3(e), role });
    }
    return out;
  };
  // Old labels stay unless their sentence is relabelled (or cut).
  const relabelled = [...roles.keys()].flatMap((n) => anchorsOf(spans[n - 1]![0], spans[n - 1]![1], 'x'));
  const overlaps = (l: StoryLabel) => relabelled.some((x) => x.src === l.src && l.s < x.e && x.s < l.e);
  const labels = (before?.labels ?? []).filter((l) => !overlaps(l));
  for (const [n, role] of roles) if (role !== 'cut') labels.push(...anchorsOf(spans[n - 1]![0], spans[n - 1]![1], role));
  labels.sort((p, q) => p.src.localeCompare(q.src) || p.s - q.s);
  const ops: Record<string, unknown>[] = [{ op: 'story', ...(structure && { structure }), labels }];
  const cuts = [...roles].filter(([, r]) => r === 'cut').map(([n]) => n).sort((p, q) => q - p);
  for (const n of cuts) {
    const [a, b] = spans[n - 1]!;
    const prev = words[a - 1], next = words[b + 1];
    const from = prev ? (prev.e + words[a]!.s) / 2 : words[a]!.s;
    const to = next ? (words[b]!.e + next.s) / 2 : words[b]!.e;
    ops.push({ op: 'cut', from: r3(from), to: r3(to) });
  }
  const named = [...roles].filter(([, r]) => r !== 'cut').length;
  return { ops, note: `story${structure ? ` ${structure}` : ''}: ${named} sentence${named === 1 ? '' : 's'} labelled${cuts.length ? `, ${cuts.length} cut (${cuts.sort((p, q) => p - q).join(', ')})` : ''}; ${labels.length} anchored label${labels.length === 1 ? '' : 's'} in all` };
}
