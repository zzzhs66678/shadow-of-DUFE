import test from 'node:test';
import assert from 'node:assert/strict';
import { assessProductionAudit } from '../scripts/audit-production-dependencies.mjs';
import { mkdtemp, writeFile, unlink, rmdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const clean = () => ({ auditReportVersion: 2, vulnerabilities: {}, metadata: { vulnerabilities: { high: 0, critical: 0, total: 0 } } });
test('production dependency audit accepts a clean result and moderate-only reports at the high threshold', () => {
  assert.equal(assessProductionAudit(clean(), 0), null);
  const moderate = clean(); moderate.vulnerabilities.example = { severity: 'moderate' }; moderate.metadata.vulnerabilities.total = 1;
  assert.equal(assessProductionAudit(moderate, 0), null);
});
test('production dependency audit rejects any high/critical finding, without the former build-chain exception', () => {
  for (const severity of ['high','critical']) {
    const report = clean(); report.vulnerabilities.braces = { severity }; report.metadata.vulnerabilities[severity] = 1;
    assert.match(assessProductionAudit(report, 1), /require remediation: braces/);
    assert.match(assessProductionAudit(report, 0), /require remediation/);
    delete report.vulnerabilities.braces;
    assert.match(assessProductionAudit(report, 0), /require remediation/);
  }
});
test('production dependency audit fails closed on transport errors, malformed data and non-success exit', () => {
  for (const report of [null, {}, { ...clean(), error: { code: 'ENOAUDIT' } }, { ...clean(), vulnerabilities: [] },
    { ...clean(), vulnerabilities: 'invalid' }, { ...clean(), vulnerabilities: { example: null } }]) {
    assert.match(assessProductionAudit(report, 0), /Invalid/);
  }
  for (const status of [null, 1, 2]) assert.match(assessProductionAudit(clean(), status), /did not complete/);
});

test('the npm command really runs its audit and propagates failures, including a worktree junction', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'dufesh-audit-cli-'));
  const fakeNpm = path.join(directory, 'audit-fixture.cjs');
  try {
    for (const vulnerable of [false,true]) {
      const report = clean();
      if (vulnerable) { report.vulnerabilities.example = { severity:'high' }; report.metadata.vulnerabilities.high = 1; report.metadata.vulnerabilities.total = 1; }
      await writeFile(fakeNpm, 'console.log(' + JSON.stringify(JSON.stringify(report)) + ');process.exitCode=' + (vulnerable ? 1 : 0));
      const result = spawnSync(process.execPath, ['scripts/audit-production-dependencies.mjs'], {
        cwd: process.cwd(), env: { ...process.env, npm_execpath: fakeNpm }, encoding:'utf8' });
      assert.equal(result.status, vulnerable ? 1 : 0);
      assert.match(result.stdout + result.stderr, vulnerable ? /require remediation/ : /No high\/critical/);
    }
  } finally { await unlink(fakeNpm); await rmdir(directory); }
});
