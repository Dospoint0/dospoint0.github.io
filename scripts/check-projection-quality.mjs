import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import ts from 'typescript';

// Load the pure TS module on all supported Node versions without a browser or Vite server.
const source = await readFile(new URL('../src/projection/quality.ts', import.meta.url), 'utf8');
const { outputText } = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
});
const {
  projectionTiers, selectProjectionTier, estimateProjectionTextureBytes, estimateProjectionPairBytes,
} = await import(`data:text/javascript;base64,${Buffer.from(outputText).toString('base64')}`);

const select = (overrides = {}) => selectProjectionTier({
  fittedWidth: 1920, fittedHeight: 1080, effectiveDpr: 1, maxTextureSize: 8192, ...overrides,
});

test('defines the tier sizes and estimates RGBA8 base levels and mip chains', () => {
  assert.deepEqual(projectionTiers, {
    '2k': { width: 1920, height: 1080 },
    '4k': { width: 3840, height: 2160 },
    '6k': { width: 5760, height: 3240 },
  });
  assert.equal(estimateProjectionTextureBytes('2k', false), 8_294_400);
  assert.equal(estimateProjectionTextureBytes('2k'), 11_058_620);
  assert.equal(estimateProjectionTextureBytes('4k', false), 33_177_600);
  assert.equal(estimateProjectionPairBytes('6k', false), 149_299_200);
  assert.equal(estimateProjectionPairBytes('6k'), 199_062_984);
});

test('selects the smallest tier covering fitted output and expected zoom', () => {
  assert.equal(select({ expectedZoom: 1 }), '2k');
  assert.equal(select({ expectedZoom: 2 }), '4k');
  assert.equal(select(), '6k');
  assert.equal(select({ fittedWidth: 1440, fittedHeight: 810 }), '4k');
  assert.equal(select({ fittedWidth: 1920, fittedHeight: 1081, expectedZoom: 2 }), '6k');
});

test('uses effective DPR on mobile, without budgeting for a niche terminal by default', () => {
  // The projection is letterboxed into the viewport; its fitted height is not the phone height.
  const mobile = { fittedWidth: 430, fittedHeight: 430 * 9 / 16, effectiveDpr: 2 };
  assert.equal(select(mobile), '2k');
  assert.equal(select({ ...mobile, effectiveDpr: 3 }), '4k');
  assert.equal(select({ ...mobile, expectedZoom: 6 }), '6k');
});

test('falls back to the largest GPU-compatible tier, including WebGL 4096', () => {
  assert.equal(select({ maxTextureSize: 4096 }), '4k');
  assert.equal(select({ maxTextureSize: 5759 }), '4k');
  assert.equal(select({ maxTextureSize: 5760 }), '6k');
  assert.equal(select({ maxTextureSize: 2048 }), '2k');
  assert.equal(select({ maxTextureSize: 1919 }), null);
});

test('caps automatic upgrades for bandwidth and measured performance hints', () => {
  assert.equal(select({ saveData: true, effectiveType: '4g' }), '2k');
  assert.equal(select({ effectiveType: 'slow-2g' }), '2k');
  assert.equal(select({ effectiveType: '2g' }), '2k');
  assert.equal(select({ effectiveType: '3g' }), '4k');
  assert.equal(select({ effectiveType: '4g' }), '6k');
  assert.equal(select({ slowRendering: true }), '2k');
  assert.equal(select({ deviceMemory: 2 }), '2k');
  assert.equal(select({ deviceMemory: 4 }), '4k');
  assert.equal(select({ deviceMemory: 8 }), '6k');
  assert.equal(select({ deviceMemory: 4, effectiveType: '2g' }), '2k');
  assert.equal(select({ fittedWidth: 320, fittedHeight: 180, effectiveType: '3g' }), '2k');
});

test('manual overrides ignore soft caps but never exceed GPU compatibility', () => {
  const hints = { saveData: true, deviceMemory: 1, slowRendering: true };
  assert.equal(select({ ...hints, mode: 'low' }), '2k');
  assert.equal(select({ ...hints, mode: 'high' }), '4k');
  assert.equal(select({ ...hints, mode: 'ultra' }), '6k');
  assert.equal(select({ ...hints, mode: 'ultra', maxTextureSize: 4096 }), '4k');
  assert.equal(select({ ...hints, mode: 'high', maxTextureSize: 2048 }), '2k');
  for (const mode of ['low', 'high', 'ultra']) {
    assert.equal(select({ mode, maxTextureSize: 1024 }), null);
  }
});

test('defaults to the baseline for unusable sizing and ignores invalid optional hints', () => {
  assert.equal(select({ fittedWidth: 0 }), '2k');
  assert.equal(select({ fittedHeight: NaN }), '2k');
  assert.equal(select({ effectiveDpr: 0 }), '2k');
  assert.equal(select({ fittedWidth: 0, mode: 'high' }), '4k');
  assert.equal(select({ expectedZoom: NaN, deviceMemory: 0, effectiveType: 'unknown' }), '6k');
  assert.equal(select({ maxTextureSize: NaN }), null);
});
