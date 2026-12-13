import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { FURNISHING } from '../../src/room/furnishing';

it('documents the release build, every furnishing switch and Galaxy A06 merge thresholds', () => {
  const docs = readFileSync('docs/room-assets.md', 'utf8');
  const handoff = docs.split(/^## Bàn giao nghiệm thu nội thất\s*$/m)[1]?.split(/^## /m)[0];
  expect(handoff, 'Missing the furnishing handoff section').toBeDefined();

  for (const command of [
    'npm test',
    'npm run check',
    'npm run build && npm run verify',
    'npm run build:e2e',
    'npx --offline playwright test --list --reporter=list',
  ]) expect(handoff).toContain(command);
  expect(handoff).toContain('`dist`');
  expect(handoff).toContain('`dist-e2e`');
  expect(handoff).toContain('~/work/portfolio-room-assets/tools/a06/');
  for (const criterion of ['≤ 2.000 ms', '≥ 55 FPS', '≤ 10 MB', 'Overview', 'Walk', 'chọn đồ']) {
    expect(handoff).toContain(criterion);
  }
  expect(handoff).toMatch(/Lighthouse[^\n]*≥ 90/);
  expect(handoff).toMatch(/accessibility[^\n]*≥ 95/i);
  expect(handoff).toContain('Axe');
  expect(handoff).toMatch(/đo lại[^.\n]*trước khi merge/i);

  const { models, ...shell } = FURNISHING;
  for (const key of Object.keys(shell)) expect(handoff).toContain(`\`FURNISHING.${key}\``);
  for (const id of Object.keys(models)) expect(handoff).toContain(`\`FURNISHING.models[${JSON.stringify(id)}]\``);
});
