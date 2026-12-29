import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { processDTKBFiles } from '../lib/processors.js';
import { scopeDatasetForUser, normalizeUsersList, getAllowedTabsForUser, ROLE_DEFAULT_TABS } from '../server.js';

const NV1_PATH = '/home/antigravity/.gemini/jetski/brain/v1/default/jetski_remote_agents_3p_devbox/4d1cdd28-57a2-48bc-a02b-97d1e359f2a4/scratch/nv1.xlsx';

test('scopeDatasetForUser exposes gd3 unit and restricts Tabmis reconciliation details to admin only', () => {
  const ds = {
    meta: { units: [{ id: 'nv1', label: 'KV VII - NV1' }, { id: 'gd3', label: 'PGD số 3' }, { id: 'ALL', label: 'Toàn KV VII' }] },
    projects: [
      { code: '100', unit: 'nv1', name: 'NV1 DA', investor: 'CĐT 1', khv25: 0, khv26: 10, tt25: 0, tt26: 5, src: {} },
      { code: '200', unit: 'gd3', name: 'PGD3 DA', investor: 'CĐT 3', khv25: 0, khv26: 20, tt25: 0, tt26: 4, src: {} },
    ],
    advance_summary: [{ unit: 'nv1', maDA: '100', du: 500 }],
    advance_groups: [{ unit: 'nv1', maDA: '100', hmTm: 'HM_100_001.001', maNDKT: '9251', du: 500 }],
    advance_pending: { missingHmTm: [{ id: 'x' }], unmatchedYear: [], dcPending: [] },
    tabmis: { '100': { tt: 5 } },
    tabmisUnitProject: { 'nv1|100': { tt: 5 } },
    tabmisKbnn: { '2261': { unit: 'nv1' } },
    tabmisOda: { 'gd4|7975392|53': { vnd: { totalOda: 1 } } },
    tabmisMeta: { ckcTotalVnd: 100 },
    compareNotes: { '100': { text: 'Ghi chú', category: 'B' } },
    cross_year_vouchers: [{ u: 'nv1', c: '100', a: 1 }],
  };

  const leaderView = scopeDatasetForUser(ds, { role: 'leader', isAdmin: false, isLeader: true, isAggregator: false, isSpecialist: false, units: ['ALL'] });
  assert.deepEqual(leaderView.tabmis, {});
  assert.equal(leaderView.tabmisUnitProject, undefined);
  assert.equal(leaderView.tabmisKbnn, undefined);
  assert.equal(leaderView.tabmisOda, undefined);
  assert.equal(leaderView.tabmisMeta, undefined);
  assert.deepEqual(leaderView.compareNotes, {});
  assert.deepEqual(leaderView.cross_year_vouchers, []);
  assert.equal(leaderView.advance_pending, undefined);
  assert.equal(leaderView.projects.length, 2);

  const leaderWithReconcile = scopeDatasetForUser(ds, {
    role: 'leader', isAdmin: false, isLeader: true, isAggregator: false, isSpecialist: false, units: ['ALL'],
    extraTabs: ['reconcile'], allowedTabs: getAllowedTabsForUser('leader', ['reconcile']),
  });
  assert.deepEqual(leaderWithReconcile.tabmis, {});
  assert.equal(leaderWithReconcile.tabmisMeta, undefined);
  assert.equal(leaderWithReconcile.compareNotes['100'].text, 'Ghi chú');
  assert.equal(leaderWithReconcile.cross_year_vouchers.length, 1);

  const gd3View = scopeDatasetForUser(ds, { role: 'specialist', isAdmin: false, isLeader: false, isAggregator: false, isSpecialist: true, units: ['gd3'] });
  assert.deepEqual(gd3View.projects.map((p) => p.code), ['200']);
  assert.deepEqual(gd3View.tabmis, {});
  assert.equal(gd3View.tabmisMeta, undefined);

  const adminView = scopeDatasetForUser(ds, { role: 'admin', isAdmin: true, isLeader: false, isAggregator: false, isSpecialist: false, units: ['ALL'] });
  assert.equal(adminView.tabmisMeta.ckcTotalVnd, 100);
  assert.ok(adminView.tabmisOda['gd4|7975392|53']);
  assert.equal(adminView.advance_pending.missingHmTm.length, 1);
});

test('normalizeUsersList and getAllowedTabsForUser manage optional extraTabs safely', () => {
  const users = normalizeUsersList({
    users: [
      { email: 'lead@example.com', role: 'leader', extraTabs: ['dashboard', 'docs', 'reconcile', 'demo', 'bogus', 'demo'] },
      { email: 'spec@example.com', role: 'specialist', units: ['gd1'], extraTabs: ['reports', 'demo'] },
      { email: 'adm@example.com', role: 'admin', extraTabs: ['demo'] },
    ],
  });
  const lead = users.find((u) => u.email === 'lead@example.com');
  const spec = users.find((u) => u.email === 'spec@example.com');
  const adm = users.find((u) => u.email === 'adm@example.com');
  assert.deepEqual(lead.extraTabs, ['reconcile', 'demo']);
  assert.deepEqual(spec.extraTabs, ['demo']);
  assert.deepEqual(adm.extraTabs, []);
  assert.ok(ROLE_DEFAULT_TABS.leader.includes('docs'));
  assert.ok(!ROLE_DEFAULT_TABS.leader.includes('reconcile'));
  const leadTabs = getAllowedTabsForUser('leader', lead.extraTabs);
  assert.ok(leadTabs.includes('docs'));
  assert.ok(leadTabs.includes('reconcile'));
  assert.ok(leadTabs.includes('demo'));
  assert.ok(!leadTabs.includes('process'));
});

test('processDTKBFiles extracts advanceVouchers with ngayCT, loai, tk, signed amtVnd and c302Summary', { skip: !fs.existsSync(NV1_PATH) }, () => {
  const res = processDTKBFiles([{ originalname: 'nv1.xlsx', buffer: fs.readFileSync(NV1_PATH) }]);
  assert.ok(Array.isArray(res.advanceVouchers));
  assert.ok(Array.isArray(res.c302Summary));
  const afterDec4Tu = res.advanceVouchers.filter((v) => v.sheet === 'C301' && v.ngayCT > '2026-12-04' && /tạm ứng|tam ung/i.test(v.loai));
  const afterDec4Hu = res.advanceVouchers.filter((v) => v.sheet === 'C302' && v.ngayCT > '2026-12-04');
  assert.equal(afterDec4Tu.length, 79);
  assert.equal(afterDec4Hu.length, 51);
  assert.equal(afterDec4Tu.reduce((s, v) => s + v.amtVnd, 0), 301625803237);
  assert.equal(afterDec4Hu.reduce((s, v) => s + v.amtVnd, 0), 164633044288);
});
