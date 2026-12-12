#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import { LIGHTHOUSE_ORIGIN, LIGHTHOUSE_PAGES, LIGHTHOUSE_RUNS, lighthouseScores, redactDiagnostic, redactReport } from './room-checks.mjs';
import { artifactManifest, PRIVATE_PROFILE_VALUES } from './verify-site.mjs';

async function readEvidence(file) {
  try {
    const bytes = await readFile(file);
    return { path: file, sha256: createHash('sha256').update(bytes).digest('hex'), value: JSON.parse(bytes) };
  } catch (error) {
    return { path: file, unavailable: error.code || error.message };
  }
}

function scoredRun(raw, run, route) {
  const url = LIGHTHOUSE_ORIGIN + route;
  if (raw?.requestedUrl !== url || raw?.finalUrl !== url
    || (raw.mainDocumentUrl !== undefined && raw.mainDocumentUrl !== url)
    || (raw.finalDisplayedUrl !== undefined && raw.finalDisplayedUrl !== url)
    || typeof raw.fetchTime !== 'string' || !Number.isFinite(Date.parse(raw.fetchTime))
    || typeof raw.lighthouseVersion !== 'string' || !raw.lighthouseVersion
    || raw.fetchTime !== run.fetchedAt || raw.lighthouseVersion !== run.lighthouseVersion) return null;
  const scores = lighthouseScores(raw);
  if (!scores || !run.scores || Object.keys(scores).length !== Object.keys(run.scores).length
    || Object.entries(scores).some(([key, score]) => run.scores[key] !== score)) return null;
  return scores;
}

function browserProjects(suites, projects = new Set()) {
  for (const suite of suites ?? []) {
    for (const spec of suite.specs ?? []) {
      for (const test of spec.tests ?? []) if (test.results?.some(({ status }) => status === 'passed')) projects.add(test.projectName);
    }
    browserProjects(suite.suites, projects);
  }
  return projects;
}

async function writeQaReport() {
  const git = (args) => execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const verification = await readEvidence('artifacts/site-verification.json');
  const browser = await readEvidence('artifacts/playwright.json');
  const browserBuild = await readEvidence('artifacts/browser-build.json');
  const unit = await readEvidence('artifacts/vitest.json');
  const liveProxy = await readEvidence('artifacts/live-proxy.json');
  const performance = await readEvidence('artifacts/lighthouse-summary.json');
  const audit = await readEvidence('artifacts/npm-audit.json');
  const performanceReports = [];
  const expectedRoutes = new Map(LIGHTHOUSE_PAGES.map(([, route, performance, accessibility]) => [route, { performance, accessibility }]));
  const seenRoutes = new Set();
  const seenPaths = new Set();
  let performanceCoverage = performance.value?.origin === LIGHTHOUSE_ORIGIN;
  const auditedPages = Array.isArray(performance.value?.pages) ? performance.value.pages : [];
  for (const page of auditedPages) {
    const route = page?.route;
    const runs = Array.isArray(page?.runs) ? page.runs : [];
    if (!expectedRoutes.has(route) || seenRoutes.has(route) || runs.length !== LIGHTHOUSE_RUNS) performanceCoverage = false;
    seenRoutes.add(route);
    const scores = [];
    for (const [index, run] of runs.entries()) {
      const raw = typeof run?.report === 'string' && run.report ? await readEvidence(run.report) : { unavailable: 'Missing report path' };
      const path = !raw.unavailable && await realpath(raw.path).catch(() => null);
      const measured = scoredRun(raw.value, run, route);
      if (!path || seenPaths.has(path) || !measured) performanceCoverage = false;
      if (measured) scores.push(measured);
      if (path) seenPaths.add(path);
      performanceReports.push({ route, run: index + 1, path: raw.path, sha256: raw.sha256, unavailable: raw.unavailable, fetchedAt: raw.value?.fetchTime });
    }
    const expected = expectedRoutes.get(route);
    if (expected && scores.length === LIGHTHOUSE_RUNS) {
      const median = scores.map(({ performance }) => performance).sort((a, b) => a - b)[Math.floor(LIGHTHOUSE_RUNS / 2)];
      const minimum = Math.min(...scores.map(({ accessibility }) => accessibility));
      performanceCoverage &&= median >= expected.performance && minimum >= expected.accessibility
        && page.medianPerformance === median && page.minimumAccessibility === minimum && page.passed === true;
    }
  }
  performanceCoverage &&= seenRoutes.size === expectedRoutes.size;
  let artifact;
  try { artifact = await artifactManifest('dist'); }
  catch (error) { artifact = { unavailable: error.code || error.message }; }
  let hooksArtifact;
  try { hooksArtifact = await artifactManifest('dist-e2e'); }
  catch (error) { hooksArtifact = { unavailable: error.code || error.message }; }
  const testedProjects = browserProjects(browser.value?.suites);
  const allProjects = ['desktop-chromium', 'mobile-chromium', 'release-chromium'].every((name) => testedProjects.has(name));
  const bindings = browserBuild.value;
  const browserArtifactMatches = Boolean(bindings?.schemaVersion === 2 && artifact.digest && hooksArtifact.digest
    && artifact.digest !== hooksArtifact.digest && bindings.releaseArtifactDigest === artifact.digest
    && bindings.hooksArtifactDigest === hooksArtifact.digest);
  const failedBrowser = (browser.value?.stats?.unexpected || 0) > 0 || (browser.value?.stats?.flaky || 0) > 0;
  const report = {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    source: {
      commit: git(['rev-parse', 'HEAD']),
      branch: git(['branch', '--show-current']),
      workingTree: git(['status', '--porcelain']).split('\n').filter(Boolean),
      node: process.version,
    },
    artifact,
    hooksArtifact,
    evidence: {
      staticVerification: {
        path: verification.path,
        sha256: verification.sha256,
        unavailable: verification.unavailable,
        passed: verification.value?.passed,
        artifactMatches: Boolean(verification.value?.artifact?.digest && verification.value.artifact.digest === artifact.digest),
        issues: verification.value?.failures,
      },
      browserAcceptance: {
        path: browser.path,
        sha256: browser.sha256,
        unavailable: browser.unavailable,
        passed: browser.value ? !failedBrowser && browser.value.stats?.expected > 0 : null,
        artifactMatches: browserArtifactMatches,
        completeRun: bindings?.filteredRun === false && allProjects,
        buildBinding: { path: browserBuild.path, sha256: browserBuild.sha256, unavailable: browserBuild.unavailable, ...browserBuild.value },
        stats: browser.value?.stats,
        targets: { hooks: 'http://127.0.0.1:4321', release: 'http://127.0.0.1:4322' },
        liveProduction: false,
        externalServices: 'The AI proxy is mocked for deterministic interface/failure tests. The certificate uses locally hosted official badge artwork; tests block Credly requests to verify independence. Live AI provider responses are a separate acceptance check.',
      },
      astroCheck: process.env.QA_CHECK_STATUS || 'not recorded; consult command output',
      unitTests: {
        commandStatus: process.env.QA_UNIT_STATUS || 'not recorded; consult command output',
        path: unit.path,
        sha256: unit.sha256,
        unavailable: unit.unavailable,
        passed: unit.value?.success,
        total: unit.value?.numTotalTests,
        passedCount: unit.value?.numPassedTests,
        failedCount: unit.value?.numFailedTests,
      },
      build: process.env.QA_BUILD_STATUS || 'not recorded; consult command output',
      performance: {
        path: performance.path,
        sha256: performance.sha256,
        unavailable: performance.unavailable,
        passed: performance.value?.passed === true && performanceCoverage,
        artifactMatches: Boolean(performance.value?.artifactDigest && performance.value.artifactDigest === artifact.digest && performance.value.artifactMatches),
        origin: performance.value?.origin,
        liveProduction: false,
        method: performance.value?.method,
        pages: performance.value?.pages,
        rawReports: performanceReports,
      },
      dependencyAudit: {
        path: audit.path,
        sha256: audit.sha256,
        unavailable: audit.unavailable,
        vulnerabilities: audit.value?.metadata?.vulnerabilities,
        scope: 'Package audit is separate from static/browser/performance acceptance. Review advisories and affected build/server paths; no server runtime is shipped in the Pages artifact.',
      },
      externalProxyConnectivity: {
        path: liveProxy.path,
        sha256: liveProxy.sha256,
        unavailable: liveProxy.unavailable,
        observation: liveProxy.value,
        scope: 'Separate connectivity and CORS observation from the existing live origin. Not acceptance of this new static interface or its complete chatbot prompt.',
      },
    },
    liveProductionAcceptance: 'Not run. Deploy and verify HTTP status, clean paths, custom 404, HTTPS, and www redirect separately.',
    thirdPartyAccessibility: 'The certificate uses locally hosted official badge artwork and an external verification link, with no vendor iframe or script. Earlier Credly iframe contrast observations describe the previous embedding, not this build.',
    historicalEvidence: 'Legacy evidence/ files describe the previous one-page/game build and are not acceptance evidence for this artifact.',
  };
  await mkdir('artifacts', { recursive: true });
  await writeFile('artifacts/qa-report.json', `${JSON.stringify(redactReport(report, PRIVATE_PROFILE_VALUES), null, 2)}\n`);
  console.log(redactDiagnostic(`QA report: artifacts/qa-report.json (commit ${report.source.commit.slice(0, 7)}, artifact ${artifact.digest?.slice(0, 12) || 'unavailable'})`, PRIVATE_PROFILE_VALUES));
  if (!report.evidence.staticVerification.passed || !report.evidence.staticVerification.artifactMatches
    || report.evidence.browserAcceptance.passed !== true || !report.evidence.browserAcceptance.artifactMatches
    || !report.evidence.browserAcceptance.completeRun
    || report.evidence.performance.passed !== true || !report.evidence.performance.artifactMatches
    || unit.value?.success !== true
    || (process.env.QA_CHECK_STATUS !== undefined && process.env.QA_CHECK_STATUS !== 'success')
    || (process.env.QA_UNIT_STATUS !== undefined && process.env.QA_UNIT_STATUS !== 'success')
    || (process.env.QA_BUILD_STATUS !== undefined && process.env.QA_BUILD_STATUS !== 'success')) process.exitCode = 1;
}

try {
  await writeQaReport();
} catch (error) {
  console.error(redactDiagnostic(error.message, PRIVATE_PROFILE_VALUES));
  process.exitCode = 1;
}
