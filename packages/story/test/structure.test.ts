import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cue, lexicon, listLexicons, readingLang } from '../../speech/src/lexicon.ts';
import { listStructures, loadStructure, loadStructures } from '../src/structures.ts';
import { chooseStructure, fitStructure, type RoleUnit } from '../src/structure.ts';
import { readStory, sentenceTable } from '../src/story-read.ts';
import { roleBeatKind, roleCreative, roleMoment, ROLES } from '../src/roles.ts';

/** Words from a script: one word every 0.3 s, a 0.7 s gap after each sentence. */
function words(script: string): { w: string; s: number; e: number }[] {
  const out: { w: string; s: number; e: number }[] = [];
  let t = 0.2;
  for (const sent of script.split('\n')) {
    for (const w of sent.trim().split(/\s+/)) { out.push({ w, s: t, e: t + 0.25 }); t += 0.3; }
    t += 0.7;
  }
  return out;
}

test('lexicons: English keeps the moments patterns verbatim; Hindi and Hinglish load', () => {
  assert.deepEqual(listLexicons(), ['en', 'hi', 'hinglish']);
  assert.equal(cue('en', 'word.number', 'word')!.source, '^(two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty|thirty|forty|fifty|hundred|thousand|million|billion|half|double|triple|twice)$');
  assert.equal(cue('en', 'word.cta', 'word')!.source, '^(follow|subscribe|comment|share|save|download|dm)$');
  assert.ok(cue('hi', 'cta')!.test('इस वीडियो को शेयर करें और फॉलो करें'));
  assert.ok(cue('hi', 'word.claim', 'word')!.test('सबसे'));
  assert.ok(!cue('hi', 'cta')!.test('फॉलोअर्स बढ़ गए'), 'a cue matches whole words: फॉलो is not फॉलोअर्स');
  assert.ok(cue('hinglish', 'cta')!.test('toh abhi follow karo'));
  assert.ok(cue('hinglish', 'step', 'lead')!.test('sabse pehle app kholo'));
  assert.equal(cue('es', 'cta'), undefined, 'no lexicon, no cue');
  assert.equal(lexicon('en-US')!.lang, 'en');
});

test('reading language: the script corrects the recogniser', () => {
  assert.equal(readingLang(words('यह सबसे आसान तरीका है।'), 'hi'), 'hi');
  assert.equal(readingLang(words('ye sabse aasan tarika hai aur bahut kaam ka hai'), 'hi'), 'hinglish');
  assert.equal(readingLang(words('ye tool kya kamaal ka hai, sabse fast hai bhai'), 'en'), 'hinglish');
  assert.equal(readingLang(words('This tool is the fastest way to edit.'), 'en'), 'en');
  assert.equal(readingLang(words('This tool is the fastest way to edit.')), 'en');
  assert.equal(readingLang(words('Esta herramienta es la más rápida.'), 'es'), 'es');
});

test('roles map onto the older vocabularies', () => {
  assert.equal(ROLES.length, new Set(ROLES).size);
  assert.equal(roleBeatKind('cta'), 'cta');
  assert.equal(roleBeatKind('demo'), 'product');
  assert.equal(roleMoment('step'), 'topic');
  assert.equal(roleMoment('turn'), 'contrast');
  assert.equal(roleCreative('result'), 'payoff');
});

test('structure library: talking-head structures load and validate', () => {
  const ids = listStructures().filter((s) => s.genre === 'talking-head').map((s) => s.id);
  for (const id of ['problem-solution', 'listicle', 'story', 'hot-take', 'myth-bust']) assert.ok(ids.includes(id), id);
  const s = loadStructure('problem-solution');
  assert.equal(s.beats[0]!.role, 'hook');
  assert.ok(s.sources.length >= 1);
  assert.throws(() => loadStructure('nope'), (e: any) => e.code === 'E_INPUT' && /problem-solution/.test(e.message));
});

const U = (spec: [number, number, string?][]): RoleUnit[] => spec.map(([t0, t1, role]) => ({ t0, t1, role: role as RoleUnit['role'] }));

test('fit: a complete problem-solution talk fits with nothing missing', () => {
  const s = loadStructure('problem-solution');
  const f = fitStructure(U([[0.2, 3, 'hook'], [3.5, 8, 'problem'], [8.5, 12, 'problem'], [12.5, 18, 'reveal'], [18.5, 24, 'proof'], [24.5, 27, 'cta']]), s, 27.5);
  assert.deepEqual(f.missing, []);
  assert.equal(f.misplaced.length, 0);
  assert.equal(f.coverage, 1);
  assert.ok(f.score >= 0.95, String(f.score));
  assert.deepEqual(f.beats.map((b) => b.role), ['hook', 'problem', 'reveal', 'proof', 'cta']);
  assert.equal(f.findings.length, 0, JSON.stringify(f.findings));
});

test('fit: a missing reveal, an early call to action and a late first word are reported', () => {
  const s = loadStructure('problem-solution');
  const f = fitStructure(U([[1.2, 4, 'hook'], [4.5, 9, 'cta'], [9.5, 14, 'problem'], [14.5, 20, undefined]]), s, 20);
  assert.deepEqual(f.missing, ['reveal']);
  const codes = f.findings.map((x) => x.code);
  assert.ok(codes.includes('missing-beat'));
  assert.ok(codes.includes('slow-open'));
  assert.ok(codes.includes('beat-order') || codes.includes('cta-not-at-end'), codes.join(','));
});

test('fit: two separate asks are one too many', () => {
  const s = loadStructure('problem-solution');
  const f = fitStructure(U([[0.2, 3, 'hook'], [3.5, 8, 'problem'], [8.5, 12, 'cta'], [12.5, 18, 'reveal'], [18.5, 21, 'cta']]), s, 21);
  assert.ok(f.findings.some((x) => x.code === 'many-asks'));
});

test('choose: a list of steps fits the listicle best', () => {
  const units = U([[0.2, 3, 'hook'], [3.5, 8, 'step'], [8.5, 12, 'step'], [12.5, 18, 'step'], [18.5, 21, 'cta']]);
  const c = chooseStructure(units, loadStructures('talking-head'), 21.5);
  assert.equal(c.best!.id, 'listicle');
  assert.ok(c.fits.length >= 5);
});

test('reader: English cues, with the opening line as the hook', () => {
  const r = readStory({ words: words(`Why does your AI forget everything?
The problem is too much token usage.
Introducing Recall, a memory for your agent.
It cut our costs by 36 percent in tests.
Follow for more.`), lang: 'en', names: ['Recall'] });
  assert.equal(r.lang, 'en');
  assert.deepEqual(r.sentences.map((s) => s.role), ['hook', 'problem', 'reveal', 'proof', 'cta']);
  assert.equal(r.sentences[2]!.layer, 'lexicon');
  assert.ok(r.sentences[0]!.tags.includes('?'));
  assert.ok(r.sentences[3]!.tags.includes('#'));
  const table = sentenceTable(r.sentences);
  assert.match(table[0]!, /^1 0\.2-/);
  assert.match(table[2]!, /reveal~0\.75 @recall/);
});

test('reader: Hindi and Hinglish read with their own lexicons', () => {
  const hi = readStory({ words: words(`क्या आपका AI सब भूल जाता है?
सबसे बड़ी समस्या है टोकन का खर्च।
पेश है Recall, आपके एजेंट की याद।
इसे फॉलो करें और शेयर करें।`), lang: 'hi' });
  assert.equal(hi.lang, 'hi');
  assert.deepEqual(hi.sentences.map((s) => s.role), ['hook', 'problem', 'reveal', 'cta']);
  const hg = readStory({ words: words(`Kya aapka AI sab bhool jata hai?
Sabse badi problem hai token ka kharcha.
Pesh hai Recall, aapke agent ki memory.
Toh abhi follow karo.`), lang: 'hi' });
  assert.equal(hg.lang, 'hinglish');
  assert.deepEqual(hg.sentences.map((s) => s.role), ['hook', 'problem', 'reveal', 'cta']);
});

test('reader: a language with no lexicon reads signals only, and labels win', () => {
  const ws = words(`¿Por qué tu IA lo olvida todo?
Gasta 36 por ciento más.
Sígueme para más.`);
  const plain = readStory({ words: ws, lang: 'es', clicks: [] });
  assert.equal(plain.lexicon, false);
  assert.equal(plain.sentences[0]!.role, 'hook');
  assert.equal(plain.sentences[1]!.role, undefined, 'a figure alone is too weak to act on');
  assert.equal(plain.sentences[1]!.guess, 'proof');
  assert.equal(plain.sentences[2]!.role, undefined);
  const labelled = readStory({ words: ws, lang: 'es', labels: { 2: 'problem', 3: 'cta' } });
  assert.deepEqual(labelled.sentences.map((s) => s.role), ['hook', 'problem', 'cta']);
  assert.equal(labelled.sentences[2]!.layer, 'label');
});

test('craft: even shots are metronomic, varied ones are not; a b-roll cut is left alone', async () => {
  const { rhythmFindings, structureFindings } = await import('../../render/src/craft-checks.ts');
  const rhythm = loadStructure('problem-solution').rhythm;
  const tl = (lens: number[]) => {
    let t = 0;
    return { v: 1, seq: 0, settings: { w: 1080, h: 1920, fps: 30 }, clips: lens.map((d, i) => { const c = { id: `c${i}`, src: 'v1', in: t, out: t + d, speed: 1 }; t += d; return c; }), broll: [], layout: [] } as never;
  };
  assert.equal(rhythmFindings(tl([3, 3, 3.1, 3, 2.9, 3, 3]), rhythm)[0]?.code, 'metronomic-cutting');
  assert.deepEqual(rhythmFindings(tl([1.2, 4.5, 2, 6, 1.5, 3, 2.4]), rhythm), []);
  assert.deepEqual(rhythmFindings(tl([3, 3, 3]), rhythm), [], 'too few shots to judge');
  const fit = fitStructure([{ t0: 0, t1: 5, role: 'hook' }, { t0: 5, t1: 9, role: 'cta' }, { t0: 9, t1: 20, role: 'reveal' }], loadStructure('problem-solution'), 20);
  const f = structureFindings(fit);
  assert.ok(f.some((x) => x.code === 'missing-beat') && f.every((x) => x.severity !== 'info' || x.msg));
});

test('choose: when two structures both fit, the one whose beats name the roles wins', () => {
  const roles = ['hook', 'context', 'turn', 'turn', 'result', 'lesson', 'cta'] as const;
  const units = roles.map((role, i) => ({ t0: 0.2 + i * 3, t1: 0.2 + i * 3 + 2.7, role }));
  const r = chooseStructure(units, loadStructures('talking-head'), 21.5);
  assert.equal(r.best?.id, 'story');
  assert.equal(r.open, true, 'myth-bust fits as well: the editor is told to choose');
});
