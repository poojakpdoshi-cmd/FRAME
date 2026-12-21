import { arr, bool, num, obj, oneOf, str, union, FrameError, visualSceneSchema, visualSceneContent } from '../../core/src/index.ts';
import { CHARACTER_ACTIONS, EXPRESSIONS } from './character.ts';
import { PROP_NAMES } from './props.ts';
import { compileDiagram, DIAGRAM_KINDS, THEMES, themeFromDesign, type DiagramSpec } from './diagrams.ts';

const label = str({ min: 1, max: 48, pattern: /^(?=.*\S)[^\x00-\x1f\x7f]+$/ });
const timing = {
  frames: num({ int: true, min: 6, max: 1800 }),
  transition: oneOf(['cut', 'fade'] as const).default('cut'),
};

const diagramItem = obj({
  label: str({ min: 1, max: 120, pattern: /^(?=.*\S)[^\x00-\x1f\x7f]+$/ }), icon: str({ max: 40 }).optional(), note: str({ max: 80 }).optional(),
  value: num().optional(), good: bool().optional(), cue: num({ min: 0, max: 600 }).optional(),
});
/** The diagram spec (see diagrams.ts): kind-specific item counts are checked by compileDiagram. */
export const diagramSchema = obj({
  kind: oneOf(DIAGRAM_KINDS), title: str({ min: 1, max: 120 }).optional(), items: arr(diagramItem, { max: 6 }),
  center: diagramItem.optional(), columns: arr(arr(diagramItem, { min: 1, max: 3 }), { min: 2, max: 2 }).optional(),
  columnTitles: arr(str({ min: 1, max: 24 }), { min: 2, max: 2 }).optional(), unit: str({ max: 16 }).optional(), prefix: str({ max: 8 }).optional(),
  focus: oneOf(['sequential', 'none'] as const).optional(),
  character: obj({ action: oneOf(CHARACTER_ACTIONS), expression: oneOf(EXPRESSIONS).optional(), look: num({ int: true, min: 0, max: 99 }).optional(), side: oneOf(['left', 'right'] as const).optional() }).optional(),
  prop: oneOf(PROP_NAMES).optional(),
});

export const storyboardSchema = obj({
  v: oneOf([1] as const),
  script: str({ min: 1, max: 20000, pattern: /\S/ }),
  narration: str({ pattern: /^a[1-9]\d*$/ }).optional(),
  scenes: arr(union([
    obj({ ...timing, template: oneOf(['process'] as const), title: label, steps: arr(label, { min: 2, max: 3 }),
      // Optional frame offsets, one per step, at which each step label enters (narration cues).
      cues: arr(num({ int: true, min: 0, max: 1799 }), { min: 2, max: 3 }).optional() }),
    obj({ ...timing, template: oneOf(['explanation'] as const), title: label, point: label }),
    obj({ ...timing, template: oneOf(['comparison'] as const), first: label, second: label }),
    obj({ ...timing, template: oneOf(['diagram'] as const), diagram: diagramSchema, theme: str({ max: 24 }).optional() }),
    obj({ ...timing, template: oneOf(['custom'] as const), visual: visualSceneContent }),
  ]), { min: 1, max: 16 }),
});

export const STORYBOARD_FPS = 30;

export function compileStoryboard(input: unknown, design?: { text?: string; accent?: string; accent2?: string; panel?: string; headFamily?: string; bodyFamily?: string }) {
  const parsed = storyboardSchema.parse(input);
  if (!parsed.ok) throw new FrameError('E_INPUT', parsed.issues.map(({ path, msg }) => `${path}: ${msg}`).join('; '));
  let frames = 0;
  const scenes = parsed.value.scenes.map((scene, i) => {
    const at = frames / STORYBOARD_FPS;
    frames += scene.frames;
    const duration = scene.frames / STORYBOARD_FPS;
    if (scene.template === 'process' && scene.cues) {
      if (scene.cues.length !== scene.steps.length) throw new FrameError('E_INPUT', `scene ${i + 1}: cues needs one frame offset per step`);
      if (scene.cues.some((cue, n) => cue >= scene.frames || (n && cue <= scene.cues![n - 1]!))) {
        throw new FrameError('E_INPUT', `scene ${i + 1}: cues must increase and stay inside the scene`);
      }
    }
    // The three legacy templates are thin wrappers over the diagram compiler.
    let diagram: DiagramSpec | undefined, themeName = 'theme' in scene ? scene.theme : undefined;
    if (scene.template === 'process') {
      diagram = { kind: 'flow', title: scene.title, items: scene.steps.map((label, n) => ({ label,
        cue: Math.round((scene.cues?.[n] ?? Math.round(n * scene.frames / scene.steps.length)) ) / STORYBOARD_FPS })) };
    } else if (scene.template === 'explanation') {
      diagram = { kind: 'headline', title: scene.title, items: [{ label: scene.point }] };
    } else if (scene.template === 'comparison') {
      diagram = { kind: 'compare', items: [], columns: [[{ label: scene.first }], [{ label: scene.second }]] };
    } else if (scene.template === 'diagram') diagram = scene.diagram as DiagramSpec;
    const theme = themeName ? themeName : themeFromDesign(design);
    if (themeName && !THEMES[themeName]) throw new FrameError('E_INPUT', `scene ${i + 1}: unknown theme "${themeName}"; one of ${Object.keys(THEMES).join(', ')}`);
    let visual: { styles?: unknown[]; layers: unknown[]; camera?: unknown[] };
    if (scene.template === 'custom') visual = scene.visual;
    else {
      try {
        const out = compileDiagram(diagram!, { duration, theme: typeof theme === 'string' ? THEMES[theme] : theme, ratio: '9:16', maxLayers: scene.transition === 'fade' ? 31 : 32, seed: `${i}` });
        visual = out.content;
      } catch (e) {
        throw e instanceof FrameError ? new FrameError('E_INPUT', `scene ${i + 1}: ${e.message}`) : e;
      }
    }
    if (scene.template === 'custom' && scene.transition === 'fade' && scene.visual.camera) {
      throw new FrameError('E_INPUT', `scene ${i + 1}: fade requires a scene without camera keys`);
    }
    const spec = visualSceneSchema.parse({
      ...visual, v: 1, ratio: '9:16', at, duration,
      layers: scene.transition === 'cut' ? visual.layers : [...visual.layers, {
        id: 'storyboardFade', kind: 'rect', w: 1, h: 1, overlap: true, bleed: true, style: 'storyboardBlack',
        end: Math.min(9, scene.frames) / STORYBOARD_FPS,
        keys: [{ t: 0, o: 1 }, { t: (Math.min(9, scene.frames) - 1) / STORYBOARD_FPS, o: 0 }],
      }],
      ...(scene.transition === 'fade' && { styles: [...(visual.styles ?? []), { id: 'storyboardBlack', color: '#000000' }] }),
    });
    if (!spec.ok) throw new FrameError('E_INPUT', `scene ${i + 1}: ${spec.issues.map(({ path, msg }) => `${path}: ${msg}`).join('; ')}`);
    return { frames: scene.frames, spec: spec.value };
  });
  return { script: parsed.value.script, narration: parsed.value.narration, frames, scenes };
}
