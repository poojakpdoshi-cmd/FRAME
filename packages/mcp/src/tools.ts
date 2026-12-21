/**
 * MCP tool definitions. Designed for token economy and interoperability:
 *  - 10 tools; names match ^[a-zA-Z0-9_-]{1,64}$ (Claude, Antigravity, OpenAI reject dots)
 *    and stay short so "server + tool" fits Cursor's 60-char limit.
 *  - Short descriptions; detailed references are fetched on demand via video_help.
 *  - Every tool accepts optional `project` (path; defaults to FRAME_PROJECT or the
 *    server's working directory) and `detail` (minimal|standard|debug).
 */
import { obj, str, num, bool, oneOf, arr, any, union, record, type Schema } from '../../core/src/schema.ts';
import { BEAT_KINDS } from '../../engine/src/direction.ts';
import { GENRES } from '../../story/src/director.ts';
import { PRESET_KINDS } from '../../story/src/presets.ts';

const project = { project: str().optional() };
const detail = { detail: oneOf(['minimal', 'standard', 'debug'] as const).optional() };
const anchor = union([num(), str()]);

export interface ToolDef {
  name: string;
  description: string;
  schema: Schema<Record<string, unknown>>;
  annotations?: Record<string, boolean>;
}

/** Descriptions are terse on purpose: tool definitions are re-sent on every agent turn. */
export const TOOLS: ToolDef[] = [
  {
    name: 'video_import',
    description: 'Register media files. Returns asset ids (v1 video, a1 audio, i1 image); same content keeps its id. library={kind,title,description,tags,licence:{id,source,attribution,url},provenance,genuine} adds visual assets (images, clips, screen recordings, SVG, charts, diagrams) to the asset library instead.',
    schema: obj({ paths: arr(str({ min: 1 }), { min: 1, max: 50 }), library: record(any()).optional(), ...project }),
  },
  {
    name: 'video_reference',
    description: 'Analyze imported reference video for cut pacing, shot-scale distribution, and visual color palette (style:true). Cached, compact output.',
    schema: obj({ asset: str({ min: 1 }), style: bool().optional(), threshold: num({ min: 0.05, max: 0.8 }).optional(), sampleFps: num({ min: 2, max: 30 }).optional(),
      maxSeconds: num({ min: 1, max: 300 }).optional(), minGapSec: num({ min: 0.1, max: 2 }).optional(), ...project, ...detail }),
    annotations: { readOnlyHint: true },
  },
  {
    name: 'video_transcribe',
    description: 'Local speech-to-text, word timestamps, cached. Pass asset or assets[] (batch), glossary[] for proper nouns/jargon, or file(srt/vtt/json). engine auto|whisper.cpp|faster-whisper|import. Result content.verdict "review" means words are missing or untrustworthy: then use clean:true (denoise first), byPhrase:true (recognise each phrase alone; automatic when speech is skipped) and tryLangs (e.g. ["gu","hi"]), and confirm facts with the user.',
    schema: obj({ asset: str().optional(), assets: arr(str()).optional(), clean: bool().optional(), byPhrase: bool().optional(), tryLangs: arr(str()).optional(), engine: str().optional(), lang: str().optional(), model: str().optional(), file: str().optional(), prompt: str().optional(), glossary: arr(str()).optional(), force: bool().optional(), wait: num().optional(), ...project }),
  },
  {
    name: 'video_plan',
    description: `Build an edit from transcript+template, compile high-level intent/presets (${PRESET_KINDS.join('|')}), or compile script/storyboard JSON. off: sfx,graphics,zooms,transitions; graphicsEngine scene (default: automatic figures/lists/keywords/CTA/title as measured scene compositions) | legacy (flat presets). mode=structured: inspectable plan from footage intelligence (action build|show|refresh|override|compile). mode=produce: persistent pipeline ingest->...->preview->inspect->correct->final (action start|resume|revise|status|report|approve|variants|fulfill|capture|critique|demo|preferences; asset or assets[]; genre ${GENRES.join('|')}; goal; understanding (frame.understanding/1); direction (frame.direction/2, beats:[{at, kind ${BEAT_KINDS.join('|')}, ...}]); variants compares profiles[] with optional render:true; approve saves house style + records pending agent-recommendations (active promotion requires human CLI confirmation); preferences op get|approve|reject|quarantine across 9 domains (promote/update/revert/reset/restore-quarantine require human CLI); capture uses url, hosts, selector, title, tags; critique submits findings[] + reviewerKind (agent-self-review|independent-critic) + inspectedFrames[{path,observation}] from video_inspect {what:"review"}; demo takes demo (frame.demo/1) plus hosts; section supports visual-plan|semantics|camera|audio|requirements|script|quality).`,
    schema: obj({ reference: str().optional(), src: union([str(), arr(str())]).optional(), template: str().optional(), target: num().optional(), ratio: str().optional(), title: str().optional(), sub: str().optional(), music: str().optional(), captions: record(any()).optional(), off: arr(str()).optional(), graphicsEngine: oneOf(['scene', 'legacy'] as const).optional(), script: str().optional(), storyboard: record(any()).optional(), intent: record(any()).optional(), dryRun: bool().optional(), wpm: num().optional(), theme: str().optional(), characters: bool().optional(), narration: str().optional(), mode: str().optional(), action: str().optional(), asset: str().optional(), task: str().optional(), overrides: record(any()).optional(), rebase: bool().optional(), semantic: bool().optional(), id: str().optional(), genre: str().optional(), goal: any().optional(), constraints: record(any()).optional(), until: str().optional(), section: str().optional(), profile: str().optional(), profiles: arr(str()).optional(), render: bool().optional(), name: str().optional(), memoryMB: num().optional(), requirement: str().optional(), path: str().optional(), url: str().optional(), hosts: arr(str()).optional(), selector: str().optional(), tags: arr(str()).optional(), assets: arr(str()).optional(), direction: any().optional(), understanding: any().optional(), findings: arr(any()).optional(), reviewerKind: oneOf(['agent-self-review', 'independent-critic', 'human'] as const).optional(), inspectedFrames: arr(any()).optional(), reviewSummary: str().optional(), verdict: oneOf(['needs-revision', 'acceptable', 'accepted'] as const).optional(), demo: any().optional(), preferences: str().optional(), op: str().optional(), patch: record(any()).optional(), domain: str().optional(), key: str().optional(), value: any().optional(), reason: str().optional(), entries: arr(any()).optional(), promote: bool().optional(), humanConfirmed: bool().optional(), batchId: str().optional(), rev: num().optional(), steps: num().optional(), ...project }),
  },
  {
    name: 'video_edit',
    description: 'Apply ops as one undoable revision (or dryRun:true to validate). Op = object or string: "cut 3.2 4", "delete fillers=true", "zoom @phrase to=1.2", "gfx stat @phrase props.value=90%", "captions boxed", "fx zoomin c1 d=1.2", "motion v1 2.3=start-move/box 6.2=impact@0.8,0.5" (movement you saw, checked by FRAME; anchors "motion:impact").',
    schema: obj({ ops: arr(union([str(), record(any())])).optional(), undo: num().optional(), redo: num().optional(), checkout: num().optional(), note: str().optional(), ratio: str().optional(), expectedRev: num().optional(), dryRun: bool().optional(), ...project, ...detail }),
  },
  {
    name: 'video_inspect',
    description: 'Selective state read. what project|assets|next|timeline|transcript|sentences|watch|motion|silence|audio|diarization|matchcut|diff|log|jobs|scenes|graphics|qa|check|review|footage|brief|library (action list|search|locate find=query|dups|recommend asset=v1). next: the editing method as gates, what is done and the one command to run next. sentences: the numbered paper edit, each sentence\'s story role and its fit to a structure (structure=id, genre=talking-head|product|tutorial|youtube); label with the story op. watch: a small timecoded copy of a take (asset) or of the cut, for your video reader. motion: the movements recorded with the motion op and FRAME\'s verdict on each (confirmed, snapped to the measured frame, agent-only, contradicted). graphics: a design-lead critique of the visual scenes (contrast, text size, wordiness, density, idle stretches, stagger, depth, balance, caption zone; repeated layouts, theme drift, pace): score 0-100 and findings each with layers and a fix (scene=id for one). check: FRAME judges its own edit and its newest render (defects, what the style does on purpose, a few advisories); fix=true makes the fixable defects a new revision. review: one labelled phone-scale sheet at cuts and graphic keys (look at it first) + >=540px single frames + critique questions (width). compare: two renders side by side at matched moments under neutral A/B labels (file, against, at[] or max). qa: rendered MP4 inspection + creative critique (pass genre/goal/direction/glossary). audio: source/rendered noise floor, speech/breath/transient protection & room-tone evidence. diarization: optional pinned neural speaker diarization + AV conflict detection. matchcut: feature/shape/motion correspondence evaluation across cuts. footage/brief: cached local vision/audio/semantic analysis.',
    schema: obj({ what: str().optional(), structure: str().optional(), fix: bool().optional(), asset: str().optional(), assets: arr(str()).optional(), from: num().optional(), to: num().optional(), find: str().optional(), words: bool().optional(), max: num().optional(), maxSegments: num().optional(), maxFrames: num().optional(), rev: num().optional(), scene: str().optional(), style: str().optional(), spec: record(any()).optional(), file: str().optional(), renderedRange: arr(num({ min: 0 }), { min: 2, max: 2 }).optional(), targetLufs: num().optional(), width: num().optional(), task: str().optional(), genre: str().optional(), goal: any().optional(), direction: any().optional(), glossary: arr(str()).optional(), externalReviewCompleted: bool().optional(), reviewEvidence: record(any()).optional(), faces: bool().optional(), ocr: bool().optional(), temporalText: bool().optional(), semantic: bool().optional(), gestures: bool().optional(), action: str().optional(), kind: str().optional(), minScore: num().optional(), product: str().optional(), force: bool().optional(), maxSeconds: num().optional(), against: str().optional(), at: arr(num({ min: 0 })).optional(), ...project, ...detail }),
    annotations: { readOnlyHint: true },
  },
  {
    name: 'video_render',
    description: 'Render MP4 with cached segments. preview: half-res; range [s,e]; scene: half-res; alpha: graphics-only; frames: contact sheet.',
    schema: obj({ preview: bool().optional(), range: arr(anchor).optional(), scene: str().optional(), quality: str().optional(), out: str().optional(), alpha: bool().optional(), frames: num().optional(), rev: num().optional(), parallel: num().optional(), encoder: str().optional(), wait: num().optional(), ...project, ...detail }),
  },
  {
    name: 'video_status',
    description: 'Job progress/result; cancel=true stops; wait=N blocks N s.',
    schema: obj({ job: str(), cancel: bool().optional(), wait: num().optional(), ...project }),
  },
  {
    name: 'video_help',
    description: 'Reference & selective skill router: workflow|skills|production|direction|design|motion|ops|anchors|presets|templates|sfx|icons|captions|storyboard|scene. Pass topic="skills" with need/genre/stage/beat to retrieve only the 2-4 most relevant frame://skills/<slug> resources.',
    schema: obj({ topic: str().optional(), schema: bool().optional(), need: str().optional(), genre: str().optional(), stage: str().optional(), beat: str().optional(), max: num({ int: true, min: 1, max: 6 }).optional(), read: bool().optional(), ...project }),
    annotations: { readOnlyHint: true },
  },
  {
    name: 'video_research',
    description: 'Before editing: research how viral videos of this type are edited. action plan (queries to search), save (guide with sources and settings, or offline:true for built-in rules), show. Later FRAME choices cite the guide.',
    schema: obj({ action: oneOf(['plan', 'save', 'show'] as const).optional(), genre: str().optional(), topic: str().optional(), platform: str().optional(), audience: str().optional(), guide: record(any()).optional(), offline: bool().optional(), ...project }),
  },
  {
    name: 'video_doctor',
    description: 'Check FFmpeg, encoders, local speech engines; models=true adds semantic model status. install=[names] returns the download plan (sizes, licences); with confirm=true it downloads. setup=true: full readiness plan (core/speech/vision/OCR/fonts, what each missing piece disables, sizes, licences); setup=true + install=[ids|groups] + confirm=true installs into FRAME home.',
    schema: obj({ models: bool().optional(), install: arr(str()).optional(), confirm: bool().optional(), setup: bool().optional() }),
    annotations: { readOnlyHint: true },
  },
];

export function toolList(): Record<string, unknown>[] {
  return TOOLS.map((t) => ({ name: t.name, description: t.description, inputSchema: t.schema.json, ...(t.annotations ? { annotations: t.annotations } : {}) }));
}
