import { test } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { existsSync, promises as fsp, writeFileSync } from 'node:fs';
import {
  AUDIO_INTEL_SR,
  analyzePcmEvidence,
  analyzeAudioEvidence,
  compareAudioSources,
  buildNonPeriodicRoomTone,
  extractSourceRoomTone,
  denoisePcmBuffers,
  writeFloatWav,
} from '../packages/media/src/audio-intel.ts';
import { finalMixArgs } from '../packages/render/src/audio.ts';
import { emptyTimeline, newClip } from '../packages/core/src/timeline.ts';
import { runInspector } from '../packages/render/src/inspector.ts';
import { ffmpegInfo } from '../packages/media/src/ffmpeg.ts';
import * as api from '../packages/engine/src/api.ts';
import { produce } from '../packages/engine/src/production.ts';
import { run } from '../packages/media/src/exec.ts';

function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(1664525, s) + 1013904223) >>> 0;
    return (s / 0x100000000) * 2 - 1;
  };
}

function makeSpeechWithEnv(durSec: number, noiseAmp: number, seed = 42, opts: { hum?: boolean; transientAt?: number; breathAt?: number } = {}) {
  const sr = AUDIO_INTEL_SR;
  const n = Math.round(durSec * sr);
  const buf = new Float32Array(n);
  const rand = rng(seed);
  // Deterministic pink-ish shaped noise via one-pole filter
  let lp = 0;
  for (let i = 0; i < n; i++) {
    const w = rand();
    lp = 0.72 * lp + 0.28 * w;
    let sample = lp * noiseAmp;
    if (opts.hum) {
      const t = i / sr;
      sample += 0.015 * Math.sin(2 * Math.PI * 60 * t) + 0.008 * Math.sin(2 * Math.PI * 120 * t);
    }
    buf[i] = sample;
  }
  // Inject speech syllables between 0.9s..2.2s and 3.0s..4.3s (leaving stationary speech-free spans at 0..0.85 and 2.25..2.95)
  const addSpeechSpan = (t0: number, t1: number, f0: number) => {
    const i0 = Math.round(t0 * sr), i1 = Math.round(t1 * sr);
    for (let i = i0; i < i1; i++) {
      const t = (i - i0) / sr;
      const env = Math.sin(Math.min(1, t / 0.03) * (Math.PI / 2)) * Math.sin(Math.min(1, (t1 - t0 - t) / 0.03) * (Math.PI / 2)) * (0.65 + 0.35 * Math.sin(2 * Math.PI * 3.5 * t));
      const voice =
        0.16 * Math.sin(2 * Math.PI * f0 * t) +
        0.11 * Math.sin(2 * Math.PI * (f0 * 2.1) * t) +
        0.07 * Math.sin(2 * Math.PI * 680 * t) +
        0.04 * Math.sin(2 * Math.PI * 1450 * t);
      buf[i] = buf[i]! + voice * env;
    }
  };
  addSpeechSpan(1.0, 2.2, 138);
  addSpeechSpan(3.1, 4.3, 152);
  if (opts.breathAt !== undefined) {
    const b0 = Math.round(opts.breathAt * sr);
    const bLen = Math.round(0.18 * sr);
    for (let k = 0; k < bLen && b0 + k < n; k++) {
      const env = Math.sin((Math.PI * k) / bLen);
      buf[b0 + k] = buf[b0 + k]! + rand() * 0.014 * env;
    }
  }
  if (opts.transientAt !== undefined) {
    const tr0 = Math.round(opts.transientAt * sr);
    for (let k = 0; k < Math.round(0.012 * sr) && tr0 + k < n; k++) {
      const dec = Math.exp(-k / 90);
      buf[tr0 + k] = buf[tr0 + k]! + 0.42 * dec * Math.sin((2 * Math.PI * 2400 * k) / sr);
    }
  }
  return buf;
}

test('#150 DSP: audio evidence, breathing & transient protection, conservative spectral denoise, non-periodic room tone, abstention', async () => {
  const words = [
    { w: 'hello', s: 1.0, e: 1.55 },
    { w: 'world', s: 1.6, e: 2.2 },
    { w: 'clean', s: 3.1, e: 3.65 },
    { w: 'audio', s: 3.7, e: 4.3 },
  ];

  // 1. Clean speech -> recommends no denoise (denoiseStrength = 0)
  const cleanPcm = makeSpeechWithEnv(4.6, 0.0005, 11);
  const cleanEv = analyzePcmEvidence(cleanPcm, { file: 'clean.wav', words });
  assert.equal(cleanEv.speechBasis, 'transcript');
  assert.equal(cleanEv.recommendation.denoiseStrength, 0, 'clean high-SNR recording gets zero forced denoise');

  // 2. Digital silence -> room-tone abstention with explicit reason
  const digitalSil = new Float32Array(Math.round(3 * AUDIO_INTEL_SR));
  const silEv = analyzePcmEvidence(digitalSil, { file: 'silence.wav' });
  assert.equal(silEv.noiseFloor.ambienceType, 'digital-silence');
  assert.equal(silEv.roomTone.available, false);
  assert.ok(silEv.roomTone.abstainReason, 'digital silence abstains explicitly from room tone');

  // 3. Mains hum detection
  const humPcm = makeSpeechWithEnv(4.6, 0.004, 17, { hum: true });
  const humEv = analyzePcmEvidence(humPcm, { file: 'hum.wav', words, includePsd: true });
  assert.equal(humEv.noiseFloor.humDetected, true, '60/120 Hz hum detected');
  assert.ok(humEv.recommendation.highpassHz >= 90, 'hum recommends high-pass >= 90 Hz');

  // 4. Hiss/noisy dialogue with breath & transient protection + adaptive spectral denoise
  const noisyPcm = makeSpeechWithEnv(4.6, 0.025, 29, { breathAt: 0.78, transientAt: 2.6 });
  const noisyEv = analyzePcmEvidence(noisyPcm, { file: 'noisy.wav', words, includePsd: true });
  assert.ok(noisyEv.roomTone.available && noisyEv.roomTone.best, 'identifies stationary speech-free room tone candidate');
  assert.ok(noisyEv.breathingSpans.length >= 1, 'identifies pre-speech breathing span');
  assert.ok(noisyEv.transientTimes.some((t) => Math.abs(t - 2.6) < 0.1), 'identifies impulsive transient for protection');
  assert.ok(noisyEv.recommendation.denoiseStrength > 0.15, 'recommends conservative adaptive denoise');

  const dn = denoisePcmBuffers([noisyPcm], {
    strength: noisyEv.recommendation.denoiseStrength,
    noisePsd: noisyEv.noiseFloor.psd,
    speechSpans: noisyEv.speechSpans,
    breathingSpans: noisyEv.breathingSpans,
    transientTimes: noisyEv.transientTimes,
  });
  assert.equal(dn.applied, true);
  assert.ok(dn.metrics.noiseReductionDb >= 3.5, `expected >= 3.5 dB noise reduction, got ${dn.metrics.noiseReductionDb}`);
  assert.ok(dn.metrics.speechSpectralDistortionDb < 2.2, `speech spectral distortion must stay conservative (<2.2 dB), got ${dn.metrics.speechSpectralDistortionDb}`);
  assert.ok(dn.metrics.speechLevelDeltaDb > -2.5 && dn.metrics.speechLevelDeltaDb < 1.5, `speech level preserved: ${dn.metrics.speechLevelDeltaDb} dB`);
  assert.ok(dn.metrics.transientCrestRetention >= 0.8, `transient crest preserved: ${dn.metrics.transientCrestRetention}`);
  assert.equal(dn.metrics.clippedSamples, 0);

  // 5. Non-periodic room-tone extension (no repetitive loop seam)
  const sampleSeg = noisyPcm.subarray(Math.round(0.05 * AUDIO_INTEL_SR), Math.round(0.7 * AUDIO_INTEL_SR));
  const extBed = buildNonPeriodicRoomTone([sampleSeg, sampleSeg], Math.round(6 * AUDIO_INTEL_SR), { targetDb: -50 });
  assert.equal(extBed.channels[0]!.length, Math.round(6 * AUDIO_INTEL_SR));
  assert.ok(extBed.periodicityScore < 0.28, `expected non-periodic extension (<0.28 max autocorr), got ${extBed.periodicityScore}`);
});

test('#150 end-to-end FFmpeg integration: source-derived room tone (no pink fallback), multi-source continuity & av-qa verification', async (t) => {
  let ffBin: string | undefined;
  try {
    ffBin = (await ffmpegInfo()).ffmpeg;
  } catch {
    t.skip('ffmpeg not installed');
    return;
  }
  const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'frame-p19-audio-'));
  try {
    // Verify finalMixArgs chooses roomToneFile over anoisesrc when roomToneMode='source'
    const rtDummy = path.join(tmpDir, 'source-rt.wav');
    await writeFloatWav(rtDummy, [new Float32Array(4800), new Float32Array(4800)]);
    const tlMix = emptyTimeline('16:9', 24);
    tlMix.clips.push(newClip(tlMix, 'v1', 0, 2));
    tlMix.master = { roomToneMode: 'source', roomToneFile: rtDummy, roomTone: -52 };
    const mix = finalMixArgs(tlMix, { speechList: 'speech.txt', totalSamples: 48000 * 2, out: 'out.mp4' });
    assert.ok(!mix.graph.includes('anoisesrc=c=pink'), 'source roomToneFile suppresses synthetic pink noise generator');
    assert.ok(mix.args.includes(rtDummy), 'finalMixArgs feeds authentic extracted room-tone WAV');

    // Create two multi-source clips with speech + genuine stationary ambient room tone (no digital silence)
    const wavA = path.join(tmpDir, 'srcA.wav');
    const wavB = path.join(tmpDir, 'srcB.wav');
    const pcmA = makeSpeechWithEnv(4.6, 0.022, 101);
    const pcmB = makeSpeechWithEnv(4.6, 0.008, 202);
    await writeFloatWav(wavA, [pcmA, pcmA]);
    await writeFloatWav(wavB, [pcmB, pcmB]);

    const vidA = path.join(tmpDir, 'clipA.mp4');
    const vidB = path.join(tmpDir, 'clipB.mp4');
    await run(ffBin, ['-y', '-f', 'lavfi', '-i', 'color=c=0x1d3557:s=640x360:r=24:d=4.6', '-i', wavA, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '128k', '-shortest', vidA]);
    await run(ffBin, ['-y', '-f', 'lavfi', '-i', 'color=c=0x457b9d:s=640x360:r=24:d=4.6', '-i', wavB, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '128k', '-shortest', vidB]);

    const srtA = path.join(tmpDir, 'clipA.srt');
    const srtB = path.join(tmpDir, 'clipB.srt');
    writeFileSync(srtA, '1\n00:00:01,000 --> 00:00:02,200\nFirst clear statement.\n\n2\n00:00:03,100 --> 00:00:04,300\nSecond phrase continues.\n');
    writeFileSync(srtB, '1\n00:00:01,000 --> 00:00:02,200\nAnother angle enters smoothly.\n\n2\n00:00:03,100 --> 00:00:04,300\nMatching the room ambience.\n');

    const projDir = path.join(tmpDir, 'proj');
    const ctx = { project: projDir, mediaRoots: [tmpDir], outRoots: [projDir, tmpDir], detail: 'standard' as const };
    await api.importMedia(ctx, { paths: [vidA, vidB] });
    await api.transcribe(ctx, { asset: 'v1', engine: 'import', file: srtA });
    await api.transcribe(ctx, { asset: 'v2', engine: 'import', file: srtB });

    // Multi-source inspect what:'audio'
    const audioInsp = await api.inspect(ctx, { what: 'audio' }) as { ok: number; sources?: Record<string, unknown>; comparison?: { maxFloorDeltaDb: number; targetFloorDb: number } };
    assert.equal(audioInsp.ok, 1);
    assert.ok(audioInsp.sources?.v1 && audioInsp.sources?.v2, 'inspect audio returns both sources');
    assert.ok((audioInsp.comparison?.maxFloorDeltaDb ?? 0) >= 4, 'detects inter-source noise floor difference');

    // Run full multi-source production through final
    const ctxDebug = { ...ctx, detail: 'debug' as const };
    const res = await produce(ctxDebug, {
      action: 'start',
      id: 'pAudio19',
      assets: ['v1', 'v2'],
      genre: 'informative',
      constraints: { graphics: false, zooms: false, captions: false },
      until: 'final',
    }) as { stages: { final: { out?: { file?: string; verification?: { findings: { code: string }[] } } } } };

    const finalOut = res.stages.final.out!;
    const outMp4 = path.join(projDir, finalOut.file ?? 'renders/pAudio19.mp4');
    assert.ok(existsSync(outMp4), 'final MP4 rendered');

    const prFile = JSON.parse(await fsp.readFile(path.join(projDir, '.tmep', 'productions', 'pAudio19.json'), 'utf8')) as {
      audioEvidence?: { roomTone?: { mode: string; file?: string; periodicityScore?: number } };
    };
    assert.equal(prFile.audioEvidence?.roomTone?.mode, 'source', 'real ambient sources select source-derived room tone instead of synthetic pink noise');
    assert.ok(prFile.audioEvidence?.roomTone?.file && existsSync(prFile.audioEvidence.roomTone.file), 'extracted source room-tone WAV exists');
    assert.ok((prFile.audioEvidence?.roomTone?.periodicityScore ?? 1) < 0.3, 'extracted room-tone bed is non-periodic');

    // Inspect rendered MP4 decoded audio
    const rendEv = await analyzeAudioEvidence(ffBin, outMp4);
    assert.ok(rendEv.clipping.clippedEvents < 3, `no objective audio clipping on output (${rendEv.clipping.clippedEvents})`);
    assert.ok(!(finalOut.verification?.findings ?? []).some((f) => f.code === 'audio-clipping'), 'QA reports zero audio-clipping defects');
    assert.ok(!(finalOut.verification?.findings ?? []).some((f) => f.code === 'audio-out-of-sync'), 'QA reports zero AV-sync defects');
    assert.ok(!(finalOut.verification?.findings ?? []).some((f) => f.code === 'noise-floor-discontinuity'), 'noise floor remains continuous across cut/gaps');
  } finally {
    await fsp.rm(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => {});
  }
});
