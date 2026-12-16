import { test } from 'node:test';
import assert from 'node:assert/strict';
import { exposureCorrection, gradeToMatch } from '../src/color.ts';

const st = (yAvg: number, yHigh: number, u = 128, v = 128) => ({ yAvg, yLow: 20, yHigh, uAvg: u, vAvg: v, satAvg: 30 });

test('a bright picture with a blown wall comes down and rolls off its highlights; a well exposed one is left', () => {
  const g = exposureCorrection(st(182, 232));
  assert.ok(g.exposure! < -0.2 && g.exposure! >= -0.4, `exposure ${g.exposure}`);
  assert.ok(g.highlights! <= -0.4, `highlights ${g.highlights}`);
  assert.deepEqual(exposureCorrection(st(148, 205)), {});
});

test('a darker, cooler take is brought to the reference take', () => {
  const g = gradeToMatch(st(150, 220, 124, 132), st(128, 210, 130, 126));
  assert.ok(g.exposure! > 0.15, `brighter (${g.exposure})`);
  assert.ok(g.temp! > 6500, `warmer (${g.temp})`);
  assert.deepEqual(gradeToMatch(st(150, 220), st(150, 220)), {});
});
