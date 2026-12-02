import { test } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { promises as fsp } from 'node:fs';
import {
  DIARIZE_MODELS,
  diarizeAvailability,
  diarizeAudio,
  clusterSpeakerEmbeddings,
  assignSpeakersToWords,
  reconcileAudioVisualSpeakers,
  computeDiarizationErrorRate,
  type EmbeddingWindow,
} from '../src/diarize.ts';

function unitBasis(idx: number, dim = 16, jitter = 0): number[] {
  const v = new Array<number>(dim).fill(0);
  v[idx % dim] = 1;
  v[(idx * 3 + 1) % dim] = 0.25 + jitter;
  return v;
}

test('#173 diarization availability & honest fallback: never fakes pause detection as diarization', async () => {
  const tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'frame-diar-av-'));
  const prevHome = process.env.FRAME_HOME;
  process.env.FRAME_HOME = tmp;
  try {
    assert.match(DIARIZE_MODELS.seg.licence, /MIT/);
    assert.match(DIARIZE_MODELS.embed.licence, /Apache-2\.0/);
    const av = await diarizeAvailability();
    assert.equal(av.ok, false);
    assert.ok(av.reason);

    const res = await diarizeAudio('ffmpeg', path.join(tmp, 'missing.wav'), { duration: 4 });
    assert.equal(res.ok, false);
    assert.equal(res.status, 'unavailable');
    assert.equal(res.abstained, true);
    assert.equal(res.segments.length, 0);
  } finally {
    if (prevHome === undefined) delete process.env.FRAME_HOME;
    else process.env.FRAME_HOME = prevHome;
    await fsp.rm(tmp, { recursive: true, force: true });
  }
});

test('#173 synthetic embedding clustering & DER contract: speaker count, overlaps & anonymous labels (not neural inference)', () => {
  const windows: EmbeddingWindow[] = [
    { t0: 0.2, t1: 2.0, embedding: unitBasis(0, 16, 0.01), snrDb: 22 },
    { t0: 2.1, t1: 2.45, embedding: unitBasis(1, 16, 0.02), snrDb: 18 }, // short utterance 0.35s
    { t0: 2.6, t1: 4.5, embedding: unitBasis(0, 16, -0.02), snrDb: 24 },
    { t0: 4.3, t1: 4.8, embedding: unitBasis(2, 16, 0.01), snrDb: 16, overlap: true }, // overlaps with SPEAKER_00 + 3rd speaker
    { t0: 5.0, t1: 7.2, embedding: unitBasis(1, 16, -0.01), snrDb: 20 },
    { t0: 7.5, t1: 9.2, embedding: unitBasis(2, 16, 0.03), snrDb: 14 },
  ];

  const diar = clusterSpeakerEmbeddings(windows, 9.5);
  assert.equal(diar.ok, true);
  assert.equal(diar.abstained, false);
  assert.equal(diar.speakerCount, 3, 'automatically estimates 3 speakers');
  assert.deepEqual(
    diar.speakers.map((s) => s.id).sort(),
    ['SPEAKER_00', 'SPEAKER_01', 'SPEAKER_02'],
    'uses strictly anonymous SPEAKER_XX identifiers',
  );
  assert.ok(diar.overlaps.length >= 1, 'flags overlapping speech span');
  assert.ok(diar.turns.length >= 3, 'captures rapid turn-taking');

  // DER against arbitrary permutation of ground-truth speaker names
  const ref = [
    { t0: 0.2, t1: 2.0, speaker: 'HostA' },
    { t0: 2.1, t1: 2.45, speaker: 'GuestB' },
    { t0: 2.6, t1: 4.5, speaker: 'HostA' },
    { t0: 4.3, t1: 4.8, speaker: 'PanelistC' },
    { t0: 5.0, t1: 7.2, speaker: 'GuestB' },
    { t0: 7.5, t1: 9.2, speaker: 'PanelistC' },
  ];
  const der = computeDiarizationErrorRate(diar.segments, ref);
  assert.equal(der.speakerCountError, 0);
  assert.ok(der.der < 0.05, `expected near-zero DER, got ${der.der}`);

  // Word alignment preserves speaker turns cleanly while smoothing isolated micro-flip
  const words = [
    { w: 'Welcome', s: 0.3, e: 0.9 },
    { w: 'everyone.', s: 1.0, e: 1.8 },
    { w: 'Yes!', s: 2.12, e: 2.42 },
    { w: 'Let', s: 2.7, e: 3.1 },
    { w: 'us', s: 3.2, e: 3.5 },
    { w: 'begin.', s: 3.6, e: 4.2 },
  ];
  const tagged = assignSpeakersToWords(words, diar);
  assert.equal(tagged[0]!.speaker, 'SPEAKER_00');
  assert.equal(tagged[1]!.speaker, 'SPEAKER_00');
  assert.equal(tagged[2]!.speaker, 'SPEAKER_01');
  assert.equal(tagged[3]!.speaker, 'SPEAKER_00');
});

test('#173 audio-visual reconciliation: maps visual tracks, flags off-screen narration, reports AV conflicts', () => {
  const diar = clusterSpeakerEmbeddings([
    { t0: 0.0, t1: 2.2, embedding: unitBasis(0), snrDb: 22 },
    { t0: 2.5, t1: 4.5, embedding: unitBasis(1), snrDb: 20 },
    { t0: 5.0, t1: 7.0, embedding: unitBasis(0), snrDb: 21 }, // audio says SPEAKER_00, visual intentionally conflicts below
    { t0: 7.4, t1: 9.0, embedding: unitBasis(0), snrDb: 23 }, // offscreen B-roll narration
  ], 9.2);

  const rec = reconcileAudioVisualSpeakers(diar, {
    abstained: false,
    coverage: 0.78,
    segments: [
      { t0: 0.0, t1: 2.2, track: 0, speaker: 0, confidence: 0.9 },
      { t0: 2.5, t1: 4.5, track: 1, speaker: 1, confidence: 0.88 },
      { t0: 5.0, t1: 7.0, track: 1, speaker: 1, confidence: 0.85 }, // conflict! visual track 1 while audio = SPEAKER_00
    ],
  });

  assert.equal(rec.mapping.SPEAKER_00, 'track:0');
  assert.equal(rec.mapping.SPEAKER_01, 'track:1');
  assert.equal(rec.conflicts.length, 1, 'surfaces AV conflict cleanly');
  assert.equal(rec.conflicts[0]!.audioSpeaker, 'SPEAKER_00');
  assert.equal(rec.conflicts[0]!.visualTrack, 'track:1');
  assert.equal(rec.segments[2]!.conflict, true);
  assert.ok(rec.segments[2]!.confidence < 0.6, 'lowers confidence on AV mismatch rather than guessing');
  assert.equal(rec.segments[3]!.offscreen, true, 'identifies off-screen B-roll narration');
});
