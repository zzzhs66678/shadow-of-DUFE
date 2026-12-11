import { spawnSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// GHSA-vfj7-8cjw-p6xm was withdrawn upstream on 2026-10-23.
// https://github.com/advisories/GHSA-vfj7-8cjw-p6xm
// The expired build-chain exception is removed; no advisory is allowlisted.
export function assessProductionAudit(report, status) {
  if (!report || report.auditReportVersion !== 2 || report.error || typeof report.vulnerabilities !== 'object' || !report.vulnerabilities ||
      Array.isArray(report.vulnerabilities) || !report.metadata?.vulnerabilities) return 'Invalid npm audit report.';
  const counts = report.metadata.vulnerabilities;
  if (!['high', 'critical', 'total'].every(key => Number.isSafeInteger(counts[key]) && counts[key] >= 0)) return 'Invalid npm audit counts.';
  if (Object.values(report.vulnerabilities).some(value => !value || typeof value !== 'object' ||
      !['info', 'low', 'moderate', 'high', 'critical'].includes(value.severity))) return 'Invalid npm audit finding.';
  const severe = Object.entries(report.vulnerabilities).filter(([, value]) => ['high', 'critical'].includes(value?.severity));
  if (counts.high || counts.critical || severe.length) return 'High/critical production dependencies require remediation: ' + severe.map(([name]) => name).join(', ');
  if (status !== 0) return 'npm audit did not complete successfully (status ' + status + ').';
  return null;
}

export function runProductionAudit(npmCli = process.env.npm_execpath) {
  if (!npmCli) throw new Error('Run this check through npm run audit:production so the npm CLI is known.');
  const result = spawnSync(process.execPath, [npmCli, 'audit', '--json', '--omit=dev', '--omit=optional', '--audit-level=high'],
    { encoding: 'utf8', maxBuffer: 20 * 1024 * 1024 });
  let report;
  try { report = JSON.parse(result.stdout); }
  catch { throw new Error('npm audit did not return valid JSON.'); }
  const error = assessProductionAudit(report, result.status);
  if (error) throw new Error(error);
  console.log('[production-audit] No high/critical production advisories; no exceptions.');
}

if (process.argv[1] && realpathSync(fileURLToPath(import.meta.url)) === realpathSync(process.argv[1])) {
  try { runProductionAudit(); }
  catch (error) { console.error('[production-audit] ' + error.message); process.exitCode = 1; }
}
