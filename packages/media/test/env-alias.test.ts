import assert from 'node:assert/strict';
import { test } from 'node:test';
import { adoptLegacyEnv } from '../../core/src/env.ts';
import { chromeCandidates } from '../src/chrome.ts';

test('legacy TMEP_* settings fill their FRAME_* names; FRAME_* wins when both are set', () => {
  const env: NodeJS.ProcessEnv = { TMEP_CHROME: '/legacy/chrome', TMEP_FFMPEG: '/old/ffmpeg', FRAME_FFMPEG: '/new/ffmpeg', OTHER: 'x' };
  adoptLegacyEnv(env);
  assert.equal(env.FRAME_CHROME, '/legacy/chrome');
  assert.equal(env.FRAME_FFMPEG, '/new/ffmpeg');
  assert.equal(env.FRAME_OTHER, undefined);
});

test('the browser path follows FRAME_CHROME', () => {
  const saved = process.env.FRAME_CHROME;
  try {
    process.env.FRAME_CHROME = '/frame/chrome';
    assert.equal(chromeCandidates()[0], '/frame/chrome');
  } finally {
    if (saved === undefined) delete process.env.FRAME_CHROME; else process.env.FRAME_CHROME = saved;
  }
});
