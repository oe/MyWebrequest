import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const root = process.cwd();
const workspaceSource = await readFile(join(root, 'pnpm-workspace.yaml'), 'utf8');
const configuredIgnores = new Set(workspaceSource.match(/GHSA-[a-z0-9-]+/g) ?? []);
assert.deepEqual(
  [...configuredIgnores].sort(),
  [],
  'The audit allowlist must remain empty when all dependencies are patched upstream.',
);

const auditRoot = await mkdtemp(join(tmpdir(), 'mwr-unignored-audit-'));
try {
  await Promise.all([
    writeFile(join(auditRoot, 'package.json'), await readFile(join(root, 'package.json'))),
    writeFile(join(auditRoot, 'pnpm-lock.yaml'), await readFile(join(root, 'pnpm-lock.yaml'))),
    writeFile(join(auditRoot, 'pnpm-workspace.yaml'), workspaceSource, 'utf8'),
  ]);

  const audit = spawnSync('pnpm', ['audit', '--lockfile-only', '--json'], {
    cwd: auditRoot,
    encoding: 'utf8',
    env: process.env,
  });
  if (audit.error) throw audit.error;
  assert.ok(audit.stdout.trim(), `pnpm audit produced no JSON. ${audit.stderr}`.trim());

  const report = JSON.parse(audit.stdout);
  const advisories = Object.values(report.advisories ?? {});
  const actualAdvisories = new Set(advisories.map((advisory) => advisory.github_advisory_id));
  assert.deepEqual(
    [...actualAdvisories].sort(),
    [],
    'The lockfile audit contains unexpected security advisories.',
  );
  if (report.metadata?.vulnerabilities) {
    assert.deepEqual(report.metadata.vulnerabilities, {
      info: 0,
      low: 0,
      moderate: 0,
      high: 0,
      critical: 0,
    });
  }

  console.log('The lockfile audit reported zero known vulnerabilities.');
} finally {
  await rm(auditRoot, { recursive: true, force: true });
}
