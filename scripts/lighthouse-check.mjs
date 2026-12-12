#!/usr/bin/env node
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium } from '@playwright/test';
import { LIGHTHOUSE_ORIGIN, LIGHTHOUSE_PAGES, LIGHTHOUSE_RUNS, lighthouseScores } from './room-checks.mjs';
import { artifactManifest } from './verify-site.mjs';

const origin = LIGHTHOUSE_ORIGIN;
const chromePath = process.env.CHROME_PATH || process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || chromium.executablePath();
if (!existsSync(chromePath)) throw new Error('Install Chromium with npx playwright install chromium, or set CHROME_PATH.');
await mkdir('artifacts/lighthouse', { recursive: true });
const before = await artifactManifest('dist');
const server = spawn(process.execPath, [resolve('node_modules/astro/bin/astro.mjs'), 'preview', '--host', '127.0.0.1', '--port', '4323', '--ignore-lock'], { env: { ...process.env, ROOM_TEST_HOOKS_BUILD: '0' }, stdio: 'ignore' });
let serverError;
server.on('error', (error) => { serverError = error; });
const stopServer = () => server.kill('SIGTERM');
process.once('SIGINT', () => { stopServer(); process.exit(130); });
process.once('SIGTERM', () => { stopServer(); process.exit(143); });

function runLighthouse(url, output) {
  return new Promise((resolveRun, reject) => {
    const child = spawn(process.execPath, [
      resolve('node_modules/lighthouse/cli/index.js'), url,
      '--chrome-flags=--headless=new --no-sandbox --disable-dev-shm-usage',
      '--only-categories=performance,accessibility,best-practices,seo',
      '--output=json', '--output=html', `--output-path=${output}`, '--quiet',
    ], { env: { ...process.env, CHROME_PATH: chromePath }, stdio: 'inherit' });
    child.once('error', reject);
    child.once('exit', (code, signal) => code === 0 ? resolveRun() : reject(new Error(`Lighthouse exited ${code ?? signal}`)));
  });
}

try {
  let ready = false;
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (serverError || server.exitCode !== null) throw serverError || new Error('Performance preview server exited.');
    try { ready = (await fetch(origin, { signal: AbortSignal.timeout(500) })).ok; } catch { /* Wait for preview. */ }
    if (ready) break;
    await new Promise((done) => setTimeout(done, 100));
  }
  if (!ready) throw new Error('Performance preview did not start within ten seconds.');
  const pages = [];
  for (const [name, route, performance, accessibility] of LIGHTHOUSE_PAGES) {
    const runs = [];
    for (let attempt = 1; attempt <= LIGHTHOUSE_RUNS; attempt += 1) {
      const output = `artifacts/lighthouse/${name}-${attempt}`;
      console.log(`Cold mobile Lighthouse: ${route}, run ${attempt}/${LIGHTHOUSE_RUNS}`);
      await runLighthouse(`${origin}${route}`, output);
      const result = JSON.parse(await readFile(`${output}.report.json`, 'utf8'));
      const scores = lighthouseScores(result);
      if (!scores || result.requestedUrl !== origin + route || result.finalUrl !== origin + route) {
        throw new Error('Invalid Lighthouse run for ' + route);
      }
      runs.push({
        report: `${output}.report.json`, fetchedAt: result.fetchTime, lighthouseVersion: result.lighthouseVersion,
        scores, metrics: Object.fromEntries(['first-contentful-paint', 'largest-contentful-paint', 'cumulative-layout-shift', 'total-blocking-time'].map((key) => [key, result.audits[key]?.numericValue])),
      });
      console.log(JSON.stringify(scores));
    }
    const medianPerformance = runs.map((run) => run.scores.performance).sort((a, b) => a - b)[Math.floor(LIGHTHOUSE_RUNS / 2)];
    const minimumAccessibility = Math.min(...runs.map((run) => run.scores.accessibility));
    pages.push({ route, runs, medianPerformance, minimumAccessibility, thresholds: { performance, accessibility },
      passed: medianPerformance >= performance && minimumAccessibility >= accessibility });
  }
  const after = await artifactManifest('dist');
  const report = {
    generatedAt: new Date().toISOString(), artifactDigest: before.digest,
    artifactMatches: before.digest === after.digest, origin, liveProduction: false,
    method: 'Three independent cold mobile Lighthouse runs per page with default simulated throttling. Median performance and minimum accessibility use the thresholds listed for each page.',
    pages, passed: before.digest === after.digest && pages.every((page) => page.passed),
  };
  await writeFile('artifacts/lighthouse-summary.json', `${JSON.stringify(report, null, 2)}\n`);
  console.log(`Performance acceptance ${report.passed ? 'PASS' : 'FAIL'}: artifacts/lighthouse-summary.json`);
  if (!report.passed) process.exitCode = 1;
} finally {
  stopServer();
}
