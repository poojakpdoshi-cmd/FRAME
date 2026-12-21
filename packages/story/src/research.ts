/**
 * Research guide: how viral videos of a type are edited, with sources.
 * Pure (no I/O). The agent researches online and saves a guide; FRAME's later
 * choices cite it. Without web access, a built-in guide is stored and labelled as such.
 */
export type GuideArea = 'hook' | 'structure' | 'pacing' | 'captions' | 'typography' | 'motion' | 'transitions' | 'sfx' | 'music' | 'broll' | 'color';
export interface GuideSource { id: string; url: string; title: string; kind: 'article' | 'video' | 'creator' | 'platform-doc' | 'builtin'; note?: string }
export interface GuideSettings {
  pacing?: { maxPause?: number; cutsPerMinute?: [number, number]; hookSeconds?: number };
  captions?: { style?: 'kinetic' | 'karaoke' | 'clean' | 'boxed' | 'none'; maxWords?: number; position?: 'upper' | 'middle' | 'lower'; upper?: boolean; motion?: 'pop' | 'rise' | 'reveal' | 'phrase' | 'none'; highlight?: 'color' | 'box' | 'scale' | 'none'; font?: string; emphasisFont?: string };
  motion?: { graphics?: string[]; perMinute?: number };
  transitions?: { names?: string[]; perMinute?: number };
  sfx?: { kinds?: string[]; perMinute?: number };
  music?: { mood?: string; vol?: number };
}
export interface GuideRule { area: GuideArea; rule: string; sources: string[]; set?: GuideSettings }
export interface ResearchGuide {
  kind: 'frame.research/1'; genre: string; topic: string; platform: string; audience?: string; createdAt: string;
  mode: 'live' | 'builtin'; queries: string[]; sources: GuideSource[]; rules: GuideRule[]; settings: GuideSettings; notes?: string;
}

const AREAS: GuideArea[] = ['hook', 'structure', 'pacing', 'captions', 'typography', 'motion', 'transitions', 'sfx', 'music', 'broll', 'color'];
const SOURCE_KINDS = ['article', 'video', 'creator', 'platform-doc', 'builtin'];

export function researchQueries(i: { genre: string; topic: string; platform?: string }): string[] {
  const platform = i.platform || 'instagram';
  const { genre, topic } = i;
  const year = new Date().getFullYear();
  const qs = [
    `viral ${topic} ${platform} reels editing style`,
    `how top ${genre} creators edit short form video captions pacing`,
    `${topic} reel hook examples first 3 seconds`,
    `best caption style typography for ${genre} reels`,
    `${genre} reels transitions sound effects editing breakdown`,
    `${topic} short form video retention editing tips ${year}`,
    `${platform} reels best practices ${genre} video length music`,
  ].map((q) => q.replace(/\s+/g, ' ').trim());
  return [...new Set(qs)];
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

function checkRange(errors: string[], where: string, v: unknown, lo: number, hi: number): void {
  if (v === undefined) return;
  if (typeof v !== 'number' || !Number.isFinite(v) || v < lo || v > hi) errors.push(`${where} must be a number from ${lo} to ${hi} (got ${JSON.stringify(v)})`);
}

function checkSettings(errors: string[], where: string, s: unknown): void {
  if (s === undefined) return;
  if (!isObj(s)) { errors.push(`${where} must be an object`); return; }
  const p = s.pacing;
  if (p !== undefined) {
    if (!isObj(p)) errors.push(`${where}.pacing must be an object`);
    else {
      checkRange(errors, `${where}.pacing.maxPause`, p.maxPause, 0.08, 1.5);
      checkRange(errors, `${where}.pacing.hookSeconds`, p.hookSeconds, 0, 10);
      const c = p.cutsPerMinute;
      if (c !== undefined) {
        if (!Array.isArray(c) || c.length !== 2 || c.some((n) => typeof n !== 'number' || !Number.isFinite(n) || n < 0 || n > 120)) errors.push(`${where}.pacing.cutsPerMinute must be a [lo,hi] pair of numbers 0-120`);
        else if ((c[0] as number) > (c[1] as number)) errors.push(`${where}.pacing.cutsPerMinute lo must be <= hi`);
      }
    }
  }
  const cap = s.captions;
  if (cap !== undefined) {
    if (!isObj(cap)) errors.push(`${where}.captions must be an object`);
    else checkRange(errors, `${where}.captions.maxWords`, cap.maxWords, 1, 8);
  }
  for (const k of ['motion', 'transitions', 'sfx']) {
    const v = s[k];
    if (v === undefined) continue;
    if (!isObj(v)) errors.push(`${where}.${k} must be an object`);
    else checkRange(errors, `${where}.${k}.perMinute`, v.perMinute, 0, 60);
  }
  const m = s.music;
  if (m !== undefined) {
    if (!isObj(m)) errors.push(`${where}.music must be an object`);
    else checkRange(errors, `${where}.music.vol`, m.vol, -40, 0);
  }
}

export function validateGuide(g: unknown): { ok: boolean; errors: string[]; guide?: ResearchGuide } {
  const errors: string[] = [];
  if (!isObj(g)) return { ok: false, errors: ['guide must be an object'] };
  if (g.kind !== 'frame.research/1') errors.push('kind must be "frame.research/1"');
  for (const k of ['genre', 'topic', 'platform']) if (typeof g[k] !== 'string' || !(g[k] as string).trim()) errors.push(`${k} must be a non-empty string`);
  if (g.mode !== 'live' && g.mode !== 'builtin') errors.push('mode must be "live" or "builtin"');
  if (!Array.isArray(g.queries) || g.queries.some((q) => typeof q !== 'string')) errors.push('queries must be an array of strings');
  const sources: unknown[] = Array.isArray(g.sources) ? g.sources : [];
  if (!Array.isArray(g.sources)) errors.push('sources must be an array');
  const ids = new Set<string>();
  sources.forEach((s, i) => {
    if (!isObj(s)) { errors.push(`sources[${i}] must be an object`); return; }
    if (typeof s.id !== 'string' || !s.id) errors.push(`sources[${i}].id must be a non-empty string`);
    else if (ids.has(s.id)) errors.push(`sources[${i}].id "${s.id}" is duplicated`);
    else ids.add(s.id);
    if (typeof s.url !== 'string' || !s.url) errors.push(`sources[${i}].url must be a string`);
    if (typeof s.title !== 'string' || !s.title) errors.push(`sources[${i}].title must be a string`);
    if (!SOURCE_KINDS.includes(s.kind as string)) errors.push(`sources[${i}].kind must be one of ${SOURCE_KINDS.join('|')}`);
  });
  if (g.mode === 'live') {
    const real = sources.filter((s) => isObj(s) && typeof s.url === 'string' && /^https?:\/\//.test(s.url) && s.kind !== 'builtin');
    if (real.length < 3) errors.push(`live guide needs at least 3 sources with http(s) urls that are not builtin (found ${real.length})`);
  } else if (g.mode === 'builtin') {
    if (sources.some((s) => isObj(s) && s.kind !== 'builtin')) errors.push('builtin guide: every source kind must be "builtin"');
  }
  const rules: unknown[] = Array.isArray(g.rules) ? g.rules : [];
  if (!Array.isArray(g.rules)) errors.push('rules must be an array');
  const covered = new Set<string>();
  rules.forEach((r, i) => {
    if (!isObj(r)) { errors.push(`rules[${i}] must be an object`); return; }
    if (!AREAS.includes(r.area as GuideArea)) errors.push(`rules[${i}].area must be one of ${AREAS.join('|')}`);
    else covered.add(r.area as string);
    if (typeof r.rule !== 'string' || !r.rule.trim()) errors.push(`rules[${i}].rule must be a non-empty sentence`);
    if (!Array.isArray(r.sources) || r.sources.length === 0) errors.push(`rules[${i}] (${String(r.area)}) must cite at least one source id`);
    else for (const id of r.sources) if (!ids.has(id as string)) errors.push(`rules[${i}] (${String(r.area)}) cites missing source "${String(id)}"`);
    checkSettings(errors, `rules[${i}].set`, r.set);
  });
  for (const a of ['hook', 'pacing', 'captions']) if (!covered.has(a)) errors.push(`rules must cover area "${a}"`);
  if (!isObj(g.settings)) errors.push('settings must be an object');
  else checkSettings(errors, 'settings', g.settings);
  if (errors.length) return { ok: false, errors };
  const guide = { ...(g as unknown as ResearchGuide) };
  if (typeof guide.createdAt !== 'string' || !guide.createdAt) guide.createdAt = new Date().toISOString();
  return { ok: true, errors: [], guide };
}

type Row = { s: GuideSettings; rules: [GuideArea, string][] };
const T = (p: [number, number, number, number], c: GuideSettings['captions'], mo: [string[], number], tr: [string[], number], sf: [string[], number], mu: [string, number]): GuideSettings => ({
  pacing: { maxPause: p[0], cutsPerMinute: [p[1], p[2]], hookSeconds: p[3] },
  captions: c, motion: { graphics: mo[0], perMinute: mo[1] }, transitions: { names: tr[0], perMinute: tr[1] }, sfx: { kinds: sf[0], perMinute: sf[1] }, music: { mood: mu[0], vol: mu[1] },
});

const TABLE: Record<string, Row> = {
  informative: {
    s: T([0.25, 12, 30, 1.5], { style: 'kinetic', maxWords: 3, position: 'lower', upper: false, motion: 'pop', highlight: 'color', font: 'semibold', emphasisFont: 'serif-italic' }, [['stat', 'list', 'keyword'], 4], [['cut', 'whip-pan-left', 'flash-cut'], 2], [['whoosh', 'pop', 'ui-click'], 6], ['tech', -20]),
    rules: [
      ['hook', 'Open with the single most surprising claim or number inside the first 1.5 seconds.'],
      ['structure', 'Run claim, proof, payoff, and end on the one takeaway instead of a recap.'],
      ['pacing', 'Cut every pause longer than 0.25s and change the picture roughly every 2 to 5 seconds.'],
      ['captions', 'Burn in 3-word kinetic captions in the lower third with the key word in the accent colour.'],
      ['typography', 'Pair a semibold sans for body words with a serif italic for the emphasised word.'],
      ['motion', 'Show a stat, list or keyword graphic about four times a minute, each tied to a spoken fact.'],
      ['transitions', 'Use hard cuts by default with a whip pan or flash cut only at topic changes.'],
      ['sfx', 'Place soft whooshes and pops on graphic entrances, around six per minute.'],
      ['music', 'Keep a quiet tech bed around -20 dB under the voice.'],
    ],
  },
  educational: {
    s: T([0.3, 8, 20, 2], { style: 'clean', maxWords: 4, position: 'lower', motion: 'rise', highlight: 'color' }, [['list', 'stat', 'diagram'], 3], [['cut', 'dissolve'], 1], [['pop', 'ui-click'], 4], ['calm', -22]),
    rules: [
      ['hook', 'State the problem the viewer will solve within the first 2 seconds.'],
      ['structure', 'Teach one idea per video in steps, with a one-line summary at the end.'],
      ['pacing', 'Allow pauses up to 0.3s so each step can land, with a new visual every 3 to 7 seconds.'],
      ['captions', 'Use clean 4-word captions in the lower third that rise in, with the key term coloured.'],
      ['typography', 'Keep one readable sans family and use colour, not size jumps, for emphasis.'],
      ['motion', 'Draw a list, stat or diagram for each step, around three a minute.'],
      ['transitions', 'Use plain cuts and the odd dissolve between lessons.'],
      ['sfx', 'Use subtle pops and clicks only when a new item appears.'],
      ['music', 'Keep calm music at about -22 dB so every word is clear.'],
    ],
  },
  'faceless-tutorial': {
    s: T([0.2, 15, 35, 1.5], { style: 'boxed', maxWords: 3, position: 'middle', motion: 'pop', highlight: 'box' }, [['callout', 'zoom', 'keyword'], 6], [['cut', 'zoomin', 'slideleft'], 3], [['ui-click', 'whoosh', 'pop'], 8], ['tech', -22]),
    rules: [
      ['hook', 'Show the finished result on screen in the first 1.5 seconds, then explain how.'],
      ['structure', 'Walk through the screen recording in numbered steps, one action per beat.'],
      ['pacing', 'Trim dead air over 0.2s and cut away from waiting or loading moments.'],
      ['captions', 'Use boxed 3-word captions in the middle of the frame, away from the interface being shown.'],
      ['typography', 'Make the boxed caption text bold and high-contrast so it reads over busy screens.'],
      ['motion', 'Zoom into the cursor target and add a callout on each click, about six per minute.'],
      ['transitions', 'Use cuts with a quick zoom-in or slide between steps.'],
      ['sfx', 'Add a click sound on every click and a whoosh on each zoom, about eight a minute.'],
      ['music', 'Keep a steady tech bed at about -22 dB.'],
    ],
  },
  product: {
    s: T([0.25, 12, 28, 1.5], { style: 'kinetic', maxWords: 3, position: 'lower', motion: 'pop', highlight: 'scale' }, [['callout', 'stat'], 3], [['cut', 'whip-pan-left', 'luma-fade'], 2], [['whoosh', 'ui-click', 'impact'], 6], ['upbeat', -18]),
    rules: [
      ['hook', 'Show the product doing its best thing in the first 1.5 seconds.'],
      ['structure', 'Go from problem to product to proof to call to action in that order.'],
      ['pacing', 'Keep cuts at 12 to 28 a minute and never hold a product shot over 2.5 seconds.'],
      ['captions', 'Use 3-word kinetic captions that scale up the key benefit word.'],
      ['typography', 'Use one bold brand-matched face and keep the price or offer largest on screen.'],
      ['motion', 'Add a callout label for each feature, about three a minute.'],
      ['transitions', 'Cut on motion and use a whip pan or luma fade between feature groups.'],
      ['sfx', 'Use whooshes on reveals, clicks on interface moments and an impact on the final logo.'],
      ['music', 'Use an upbeat bed around -18 dB that ducks under the voice.'],
    ],
  },
  podcast: {
    s: T([0.4, 4, 12, 2.5], { style: 'karaoke', maxWords: 5, position: 'lower', motion: 'phrase', highlight: 'color' }, [['keyword'], 1], [['cut'], 0], [[], 0], ['none', -40]),
    rules: [
      ['hook', 'Start on the strongest quote from the conversation, then roll back to the start.'],
      ['structure', 'Clip one self-contained question and answer, with the answer first when possible.'],
      ['pacing', 'Keep natural pauses up to 0.4s and cut only for speaker changes or tangents.'],
      ['captions', 'Use karaoke captions of up to 5 words that highlight each word as it is spoken.'],
      ['typography', 'Use a clean readable sans and mark the speaker name once when they start talking.'],
      ['motion', 'Add at most a keyword graphic about once a minute.'],
      ['transitions', 'Use hard cuts only.'],
      ['sfx', 'Use no sound effects so the conversation stays natural.'],
      ['music', 'Use no music under the speech.'],
    ],
  },
  cinematic: {
    s: T([1.0, 6, 20, 3], { style: 'none' }, [[], 0], [['cinematic-dissolve', 'fadeblack'], 3], [['riser', 'impact', 'ambience'], 3], ['cinematic', -16]),
    rules: [
      ['hook', 'Open on the most striking image with sound design, holding it for about 3 seconds.'],
      ['structure', 'Build in three movements: establish, escalate and resolve, cutting on emotion.'],
      ['pacing', 'Let shots breathe with pauses up to 1s and speed the cutting up toward the climax.'],
      ['captions', 'Use no burned-in captions, and subtitle only if the language needs it.'],
      ['typography', 'Keep titles minimal, in a light serif, and only at the open and close.'],
      ['motion', 'Avoid graphic overlays and let camera movement carry energy.'],
      ['transitions', 'Use slow dissolves and dips to black between scenes.'],
      ['sfx', 'Use risers into cuts, an impact at the peak and ambience to carry the quiet.'],
      ['music', 'Use a cinematic score around -16 dB that swells with the image.'],
    ],
  },
  sports: {
    s: T([1.0, 20, 45, 1], { style: 'kinetic', maxWords: 2, upper: true, motion: 'pop', highlight: 'scale' }, [['stat'], 2], [['flash-cut', 'whip-pan-left', 'zoomin'], 4], [['impact', 'whoosh', 'riser'], 8], ['energetic', -14]),
    rules: [
      ['hook', 'Open on the peak moment in the first second, then show how it happened.'],
      ['structure', 'Show build-up, peak, then replay at a different angle or in slow motion.'],
      ['pacing', 'Cut 20 to 45 times a minute on action and hold only on the peak.'],
      ['captions', 'Use 2-word uppercase kinetic captions that scale on the key word.'],
      ['typography', 'Use heavy condensed uppercase type with a stat or score in the largest size.'],
      ['motion', 'Add a stat graphic on key plays, about twice a minute.'],
      ['transitions', 'Use flash cuts, whip pans and punch-in zooms synced to the action.'],
      ['sfx', 'Use impacts on hits, whooshes on movement and a riser into the peak, about eight a minute.'],
      ['music', 'Use an energetic track at about -14 dB cut to the beat.'],
    ],
  },
  generic: {
    s: T([0.3, 8, 24, 2], { style: 'clean', maxWords: 3, position: 'lower', motion: 'rise', highlight: 'color' }, [['keyword'], 2], [['cut'], 1], [['pop'], 3], ['neutral', -20]),
    rules: [
      ['hook', 'Give the payoff or the strongest line in the first 2 seconds.'],
      ['structure', 'Keep one idea per video with a clear beginning, middle and end.'],
      ['pacing', 'Remove pauses over 0.3s and change the shot every 3 to 6 seconds.'],
      ['captions', 'Use clean 3-word lower-third captions with the key word coloured.'],
      ['typography', 'Use one readable sans family and keep text inside the safe area.'],
      ['motion', 'Add a keyword graphic for the main point, about twice a minute.'],
      ['transitions', 'Use cuts and avoid decorative transitions.'],
      ['sfx', 'Use a soft pop on graphics, about three a minute.'],
      ['music', 'Keep a neutral bed around -20 dB under the voice.'],
    ],
  },
};

export const GUIDE_GENRES: string[] = Object.keys(TABLE);

export function builtinGuide(genre: string, topic: string, platform = 'instagram'): ResearchGuide {
  const key = TABLE[genre] ? genre : 'generic';
  const row = TABLE[key]!;
  const sources: GuideSource[] = [
    { id: 's1', url: `frame://builtin/${key}`, title: `FRAME built-in ${key} editing rules`, kind: 'builtin', note: 'No web access: FRAME built-in rules, not live research.' },
  ];
  return {
    kind: 'frame.research/1', genre: key, topic, platform, createdAt: new Date().toISOString(), mode: 'builtin',
    queries: researchQueries({ genre: key, topic, platform }), sources,
    rules: row.rules.map(([area, rule]) => ({ area, rule, sources: ['s1'] })),
    settings: JSON.parse(JSON.stringify(row.s)) as GuideSettings,
    notes: 'No web access: FRAME built-in rules, not live research.',
  };
}

export function guideSettings(g: ResearchGuide): GuideSettings {
  const out: Record<string, Record<string, unknown>> = {};
  const merge = (s?: GuideSettings): void => {
    if (!s) return;
    for (const [grp, vals] of Object.entries(s)) {
      if (!vals || typeof vals !== 'object') continue;
      out[grp] = { ...(out[grp] ?? {}), ...(vals as Record<string, unknown>) };
    }
  };
  for (const r of g.rules) merge(r.set);
  merge(g.settings);
  return out as GuideSettings;
}

export function guideMarkdown(g: ResearchGuide): string {
  const L: string[] = [];
  L.push(`# Editing guide: ${g.topic || g.genre}`);
  L.push('');
  L.push(`Genre: ${g.genre} | Platform: ${g.platform} | Mode: ${g.mode} | Date: ${g.createdAt.slice(0, 10)}${g.audience ? ` | Audience: ${g.audience}` : ''}`);
  if (g.mode === 'builtin') L.push('', 'WARNING: No web access. These are FRAME built-in rules, not live research.');
  L.push('', '## How viral videos of this type are edited', '');
  for (const area of AREAS) {
    const rs = g.rules.filter((r) => r.area === area);
    if (!rs.length) continue;
    L.push(`### ${area}`);
    for (const r of rs) L.push(`- ${r.rule} [${r.sources.join(', ')}]`);
    L.push('');
  }
  L.push('## Settings FRAME will use', '', '```json', JSON.stringify(guideSettings(g), null, 2), '```', '', '## Sources', '');
  g.sources.forEach((s, i) => L.push(`${i + 1}. [${s.id}] ${s.title} - ${s.url}${s.note ? ` (${s.note})` : ''}`));
  L.push('', '## Queries used', '');
  for (const q of g.queries) L.push(`- ${q}`);
  if (g.notes) L.push('', g.notes);
  return L.join('\n') + '\n';
}

export function citeGuide(g: ResearchGuide, area: GuideArea): string {
  const r = g.rules.find((x) => x.area === area);
  if (!r) return '';
  return `guide (${g.mode}): ${r.rule} [${r.sources.join(', ')}]`;
}
