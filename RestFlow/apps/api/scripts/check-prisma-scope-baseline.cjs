#!/usr/bin/env node
/* Prevent new direct Prisma calls until the outstanding tenant-scope backlog is reduced without regressions. */
const fs = require('node:fs');
const path = require('node:path');
const reportPath = path.resolve(__dirname, '../docs/PRISMA_TENANT_ACCESS_CLASSIFIED.json');
if (!fs.existsSync(reportPath)) {
  console.error('Missing classified Prisma inventory. Run npm run audit:prisma-scope first.');
  process.exit(2);
}
const report = JSON.parse(fs.readFileSync(reportPath, 'utf8'));
const direct = report.summary?.DIRECT_TENANT_PRISMA_UNSCOPED_CANDIDATE ?? 0;
const baseline = Number(process.env.PRISMA_DIRECT_CALL_BASELINE || 213);
if (!Number.isInteger(baseline) || baseline < 0) {
  console.error('PRISMA_DIRECT_CALL_BASELINE must be a non-negative integer.');
  process.exit(2);
}
if (direct > baseline) {
  console.error(`Tenant Prisma candidate regression: ${direct} direct calls exceeds baseline ${baseline}.`);
  process.exit(1);
}
console.log(`Tenant Prisma candidate guard passed: ${direct} direct calls (baseline ${baseline}).`);
