import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { processDTKBFiles, classifySourceCode, DEFAULT_REPORT_SOURCES, buildDcReview, processTabmisFiles, diffVoucherLedger, applyVoucherLedgerMerge, aggregateDtkbVouchers, aggregateGdnVouchers, isDcDisbursementLoai } from '../lib/processors.js';
import {
  scopeDatasetForUser,
  normalizeUsersList,
  getAllowedTabsForUser,
  ROLE_DEFAULT_TABS,
  syncDisbursementsFromVouchers,
  normalizeReportSources,
  DASHBOARD_CHART_KEYS,
  DEFAULT_DASHBOARD_VISIBILITY,
  normalizeDashboardVisibility,
  crossYearVoucherKey,
  isFakeUnitInvestor,
  consolidateProjectsByDisbursementUnit,
  applyKhvKdLedgerToProjects,
  compareProjectCodeAsc,
} from '../server.js';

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

test('syncDisbursementsFromVouchers syncs newly coded KHV projects, preserves PGD-backed NV1 rows, deduplicates f53, and clears stale rows on publish-dtkb', () => {
  const vouchers = {
    c301_summary: [
      { u: 'nv1', c: '220261001', n: 'Cong an', s: ['1713', '9251', '2', '7004692', '', '', '', '0', '2261', '42'], y: '2026', a: 23500 },
      { u: 'nv1', c: '220261001', n: 'Cong an', s: ['1713', '9251', '2', '7004692', '', '', '', '0', '2261', '44'], y: '2026', a: 13580.87 },
      { u: 'nv1', c: '8169865', n: 'Cau Gia Bay', s: ['1713', '9251', '2', '8169865', '', '', '', '0', '2261', '43'], y: '2026', a: 500 },
      { u: 'gd4', c: '7975392', n: 'ODA', s: ['8211', '9251', '2', '7975392', '', '', '', '0', '2271', '44'], y: '2026', a: 8000 },
      { u: 'gd4', c: '7975392', n: 'ODA', s: ['8211', '9251', '2', '7975392', '', '', '', '0', '2271', '53'], y: '2026', a: 1000 },
      { u: 'nv1', c: '120251004', n: 'TW Cap 1', s: ['8211', '9251', '1', '7004686', '', '', '', '0', '2261', '42'], y: '2025', a: 311000 },
      { u: 'nv1', c: '8057549', n: 'Cau An Long', s: ['8211', '9301', '2', '8057549', '', '', '', '0', '2261', '44'], y: '2026', a: 10000 },
      { u: 'nv1', c: '8057549', n: 'Cau An Long Cap 4', s: ['8211', '9301', '4', '8057549', '', '', '', '0', '2261', '44'], y: '2025', a: 50768.89 },
      { u: 'nv1', c: '7845363', n: 'BV YHCT Cap 0', s: ['8211', '9301', '0', '7845363', '', '', '', '0', '2261', '0'], y: '2026', a: 4278.89 },
    ],
    dc_rows: [
      { u: 'nv1', c: '8169865', n: 'Cau Gia Bay', s: ['', '', '', '', '', '', '', '', '', '43'], y: '2026', a: 50 },
      { u: 'nv1', c: '8169865', n: 'Cau Gia Bay', s: ['', '', '', '', '', '', '', '', '', '43'], y: '2025', a: 999 }, // cross-year isolated
    ],
    c205a_rows: [
      { u: 'nv1', c: '8169865', n: 'Cau Gia Bay', s: ['', '', '', '', '', '', '', '', '', '43'], y: '2026', a: 25 },
      { u: 'nv1', c: '8169865', n: 'Cau Gia Bay', s: ['', '', '', '', '', '', '', '', '', '43'], y: '2025', a: 777 }, // cross-year isolated
    ],
    f53_summary: [
      { u: 'gd4', c: '7975392', n: 'ODA', cap: '2', t: '53', y: '2026', a: 1000 }, // overlaps c301 source 53 -> skip!
      { u: 'gd4', c: '7975392', n: 'ODA', cap: '2', t: '54', y: '2026', a: 2000 }, // non-overlapping -> include!
    ],
  };

  // Mode 1: khv-sync
  const khvProjects = [
    { unit: 'nv1', code: '220261001', name: 'Cong an', khv26: 37081, tt26: 23500, tt25: 0, tt26_dat: 0, tt26_khac: 23500, src: { xdcb: 23500 } },
    { unit: 'nv1', code: '8169865', name: 'Cau Gia Bay', khv26: 600, tt26: 400, tt25: 0, tt26_dat: 0, tt26_khac: 400, src: { ht: 400 } },
    { unit: 'nv1', code: '8057549', name: 'Cau An Long', khv26: 10000, tt26: 10000, tt25: 0, tt26_dat: 10000, tt26_khac: 0, src: { dat: 10000 } },
    { unit: 'nv1', code: '7845363', name: 'BV YHCT', khv26: 35386, tt26: 33593.52, tt25: 0, tt26_dat: 0, tt26_khac: 33593.52, src: { xdcb: 33593.52 } },
    { unit: 'nv1', code: '8181721', name: 'Chuyen doi so', khv26: 5600, tt26: 1017.51, tt25: 0, tt26_dat: 0, tt26_khac: 1017.51, src: { xdcb: 337.608, other: 679.902 }, manualDisb: true, manualDisbNote: 'Nhap thu cong' },
    { unit: 'nv1', code: '7975392', name: 'ODA KHV NV1', khv26: 191800, tt26: 120135, tt25: 0, tt26_dat: 8000, tt26_khac: 112135, src: { dat: 8000, oda: 112135 } },
    { unit: 'gd4', code: '7975392', name: 'ODA GD4', khv26: 0, tt26: 0, tt25: 0, tt26_dat: 0, tt26_khac: 0, src: {} },
  ];
  const rKhv = syncDisbursementsFromVouchers(khvProjects, {
    ...vouchers,
    c301_summary: [
      ...vouchers.c301_summary,
      { u: 'nv1', c: '8181721', n: 'Chuyen doi so', s: ['8211', '9202', '2', '8181721', '', '', '', '0', '2261', '42'], y: '2026', a: 337.608 },
    ],
  }, 2026, { mode: 'khv-sync' });
  const ca = rKhv.projects.find((p) => p.unit === 'nv1' && p.code === '220261001');
  const gb = rKhv.projects.find((p) => p.unit === 'nv1' && p.code === '8169865');
  const al = rKhv.projects.find((p) => p.unit === 'nv1' && p.code === '8057549');
  const yhct = rKhv.projects.find((p) => p.unit === 'nv1' && p.code === '7845363');
  const cds = rKhv.projects.find((p) => p.unit === 'nv1' && p.code === '8181721');
  const odaNv1 = rKhv.projects.find((p) => p.unit === 'nv1' && p.code === '7975392');
  const odaGd4 = rKhv.projects.find((p) => p.unit === 'gd4' && p.code === '7975392');
  assert.equal(ca.tt26, 37080.87);
  assert.equal(ca.tt26_dat, 13580.87);
  assert.equal(ca.src.xdcb, 23500);
  assert.equal(ca.src.dat, 13580.87);
  assert.equal(gb.tt26, 525); // 500 + 50 - 25 (cross-year isolated)
  assert.equal(al.tt26, 10000);
  assert.equal(al.tt25, 0); // cap=4 row excluded!
  assert.equal(yhct.tt26, 33593.52); // cap=0 row excluded -> preserved!
  assert.equal(cds.tt26, 1017.51); // manualDisb protected!
  assert.ok(rKhv.warnings.some((w) => w.kind === 'MANUAL_PROTECTED' && w.code === '8181721'));
  assert.equal(odaNv1.tt26, 120135); // preserved because nv1 has no direct voucher in vMap
  assert.equal(odaGd4.tt26, 11000); // 8000 + 1000 (c301) + 2000 (f53 54, deduped f53 53!)
  assert.equal(rKhv.projects.some((p) => p.code === '120251004'), false); // khv-sync must NOT inject cap!=2 c301 rows
  assert.equal(rKhv.syncedCount, 3);

  // Mode 2: publish-dtkb resets stale rows belonging to uploadedUnits, but preserves PGD-backed NV1 rows (Ban phia Bac -> gd4) and manualDisb rows
  const dtkbProjects = [
    { unit: 'nv1', code: '9999999', name: 'Deleted Voucher DA', khv26: 100, tt26: 88, tt25: 10, tt26_dat: 0, tt26_khac: 88, src: { xdcb: 88 } },
    { unit: 'nv1', code: '7975392', name: 'Ban phia Bac NV1 KHV', khv26: 191800, tt26: 120135, tt25: 0, tt26_dat: 8000, tt26_khac: 112135, src: { dat: 8000, oda: 112135 } },
    { unit: 'gd4', code: '7975392', name: 'Ban phia Bac GD4', khv26: 0, tt26: 11000, tt25: 0, tt26_dat: 0, tt26_khac: 11000, src: { oda: 11000 } },
    { unit: 'nv1', code: '8181721', name: 'Manual DA', khv26: 5600, tt26: 1017.51, tt25: 0, tt26_dat: 0, tt26_khac: 1017.51, src: { xdcb: 337.608, other: 679.902 }, manualDisb: true },
    { unit: 'gd1', code: '8888888', name: 'Other Unit Untouched', khv26: 50, tt26: 40, tt25: 0, tt26_dat: 40, tt26_khac: 0, src: { dat: 40 } },
  ];
  const rDtkb = syncDisbursementsFromVouchers(dtkbProjects, vouchers, 2026, { mode: 'publish-dtkb', uploadedUnits: ['nv1'] });
  const stale = rDtkb.projects.find((p) => p.code === '9999999');
  const bpbNv1 = rDtkb.projects.find((p) => p.unit === 'nv1' && p.code === '7975392');
  const manNv1 = rDtkb.projects.find((p) => p.unit === 'nv1' && p.code === '8181721');
  const otherU = rDtkb.projects.find((p) => p.code === '8888888');
  assert.equal(stale.tt26, 0);
  assert.equal(stale.tt25, 0);
  assert.deepEqual(stale.src, {});
  assert.equal(bpbNv1.tt26, 120135); // preserved because gd4 holds its vouchers
  assert.ok(rDtkb.warnings.some((w) => w.kind === 'PGD_BACKED_PRESERVED' && w.code === '7975392'));
  assert.equal(manNv1.tt26, 1017.51); // manualDisb never wiped even if absent from DTKB
  assert.ok(rDtkb.warnings.some((w) => w.kind === 'MANUAL_PROTECTED' && w.code === '8181721'));
  assert.equal(otherU.tt26, 40); // gd1 untouched
  assert.ok(rDtkb.projects.some((p) => p.unit === 'nv1' && p.code === '220261001' && p.tt26 === 37080.87));
  assert.equal(rDtkb.projects.some((p) => p.code === '120251004'), false); // cap=1 excluded from Tab 1/2
});

test('scopeDatasetForUser keeps linkedFromKhvLedger PGD projects and investors visible for NV1 scope', () => {
  const merged = {
    meta: { fiscal_year: 2026, units: [{ id: 'nv1', label: 'NV1' }, { id: 'gd1', label: 'GD1' }, { id: 'ALL', label: 'ALL' }] },
    investors_order: ['Ban GT', 'UBND xã Thành Công'],
    projects: [
      { unit: 'nv1', code: '8169865', name: 'Cầu Gia Bẩy', investor: 'Ban GT', khv26: 559800, tt26: 549041.82, src: { ht: 549041.82 } },
      { unit: 'gd1', code: '8194062', name: 'TĐC Thành Công', investor: 'UBND xã Thành Công', khv26: 550, tt26: 550, src: { dat: 550 }, linkedFromKhvLedger: true },
      { unit: 'gd1', code: '9999001', name: 'Riêng GD1', investor: 'UBND Khác', khv26: 0, tt26: 100, src: { xdcb: 100 } },
    ],
    c301_summary: [],
    advance_summary: [],
  };
  const scoped = scopeDatasetForUser(merged, { isAdmin: false, isLeader: false, isAggregator: false, units: ['nv1'], allowedTabs: ['dashboard', 'reports'] });
  assert.deepEqual(scoped.projects.map((p) => p.code), ['8169865', '8194062']);
  assert.deepEqual(scoped.investors_order, ['Ban GT', 'UBND xã Thành Công']);
  assert.equal(scoped.source_breakdown.dat, 550);
});

test('v2.7: classifySourceCode maps 46/66 to tpcp and 49/69 to duphong, and normalizeReportSources protects defaults', () => {
  assert.equal(classifySourceCode('46'), 'tpcp');
  assert.equal(classifySourceCode('66'), 'tpcp');
  assert.equal(classifySourceCode('49'), 'duphong');
  assert.equal(classifySourceCode('69'), 'duphong');
  assert.deepEqual(DEFAULT_REPORT_SOURCES, ['42', '43', '44', '45', '46', '49', '53', '54', '62', '63', '64', '65', '66', '69']);
  assert.deepEqual(normalizeReportSources(['042', '46', '0', 'abc']), ['42', '46']);
  assert.deepEqual(normalizeReportSources([]), DEFAULT_REPORT_SOURCES);
});

test('v2.7: processTabmisFiles normalizes positive-signed 1813/1466 in bySource breakdown', () => {
  const tsv = [
    'tai_khoan\tdutoan\tckc\tthucte\tsodu',
    '01.1813.9251.2.7928155.19.599.292.00000.2271.49.000\t0\t0\t100000000\t0',
    '01.1713.9251.2.7928155.19.599.292.00000.2271.49.000\t0\t0\t70000000\t0',
    '01.8211.9251.2.7928155.19.599.292.00000.2271.49.000\t0\t0\t110000000\t0',
  ].join('\n');
  const res = processTabmisFiles([{ originalname: 'test.tsv', buffer: Buffer.from(tsv, 'utf8') }]);
  const pj = res.byProject['7928155'];
  assert.equal(pj.vnd.totalDom, 80000000);
  assert.equal(pj.bySource.duphong.vnd, 80000000);
});

test('v2.7: buildDcReview flags excluded sources, cap!=2, cross-year, and project transfers; syncDisbursementsFromVouchers honors allowedSources, applyDc, khv25-only routing, and ignores C302', () => {
  const dcRows = [
    { u: 'nv1', c: '8169700', n: 'Chuyen di', s: ['', '', '2', '8169700', '', '', '', '0', '2261', '44'], y: '2026', cnt: 1, a: -571.134 },
    { u: 'nv1', c: '8195493', n: 'Chuyen den', s: ['', '', '2', '8195493', '', '', '', '0', '2261', '44'], y: '2026', cnt: 1, a: 571.134 },
    { u: 'nv1', c: '8204161', n: 'Nguon 12', s: ['', '', '2', '8204161', '', '', '', '0', '2261', '12'], y: '2026', cnt: 1, a: 25123.7 },
    { u: 'gd4', c: '7928155', n: 'San VD', s: ['', '', '2', '7928155', '', '', '', '0', '2271', '44'], y: '2026', cnt: 1, a: -2434.5175 },
    { u: 'gd4', c: '7928155', n: 'San VD', s: ['', '', '2', '7928155', '', '', '', '0', '2271', '49'], y: '2025', cnt: 1, a: 1217.25875 },
    { u: 'nv1', c: '8057549', n: 'Cap 4', s: ['', '', '4', '8057549', '', '', '', '0', '2261', '44'], y: '2025', cnt: 1, a: 1000 },
  ];
  const rev = buildDcReview(dcRows, 2026, DEFAULT_REPORT_SOURCES, '2');
  assert.ok(rev.find((r) => r.c === '8169700').flags.includes('PROJECT_TRANSFER'));
  assert.equal(rev.find((r) => r.c === '8204161').included, false);
  assert.ok(rev.find((r) => r.c === '8204161').flags.includes('EXCLUDED_SOURCE'));
  assert.ok(rev.find((r) => r.c === '7928155' && r.y === '2025').flags.includes('CROSS_YEAR_RECLASS'));
  assert.ok(rev.find((r) => r.c === '8057549').flags.includes('EXCLUDED_CAP'));

  const projects = [
    { unit: 'nv1', code: '8169700', name: 'Old', khv26: 0, khv25: 0, tt26: 571.134, tt25: 0, src: { dat: 571.134 } },
    { unit: 'nv1', code: '8195493', name: 'New', khv26: 199116, khv25: 0, tt26: 14655.4485, tt25: 0, src: { dat: 14655.4485 } },
    { unit: 'nv1', code: '8204161', name: 'Khan cap', khv26: 45000, khv25: 0, tt26: 29292.665, tt25: 0, src: { ht: 29292.665 } },
    { unit: 'nv1', code: '7928155', name: 'San VD KHV KD', khv26: 0, khv25: 32323, tt26: 0, tt25: 19855.56, src: { duphong: 19855.56 } },
    { unit: 'gd4', code: '7928155', name: 'San VD GD4', khv26: 0, khv25: 0, tt26: 1217.25875, tt25: 25068.206072, src: {} },
  ];
  const vouchers = {
    c301_summary: [
      { u: 'nv1', c: '8169700', n: 'Old', s: ['8211', '9402', '2', '8169700', '', '', '', '0', '2261', '44'], y: '2026', a: 571.134 },
      { u: 'nv1', c: '8195493', n: 'New', s: ['8211', '9402', '2', '8195493', '', '', '', '0', '2261', '44'], y: '2026', a: 14655.4485 },
      { u: 'nv1', c: '8204161', n: 'Khan cap', s: ['8211', '9301', '2', '8204161', '', '', '', '0', '2261', '43'], y: '2026', a: 29292.665 },
      { u: 'nv1', c: '8204161', n: 'Khan cap src12', s: ['8211', '9301', '2', '8204161', '', '', '', '0', '2261', '12'], y: '2026', a: 999 },
      { u: 'gd4', c: '7928155', n: 'San VD GD4', s: ['8211', '9301', '2', '7928155', '', '', '', '0', '2271', '49'], y: '2025', a: 25068.206072 },
      { u: 'gd4', c: '7928155', n: 'San VD GD4', s: ['1713', '9301', '2', '7928155', '', '', '', '0', '2271', '44'], y: '2026', a: 1217.25875 },
    ],
    c302_rows: [
      { u: 'nv1', c: '8204161', n: 'C302 should never affect Tab 1/2', s: ['8211', '9301', '2', '8204161', '', '', '', '0', '2261', '43'], y: '2026', a: 55555 },
    ],
    dc_rows: dcRows,
    c205a_rows: [],
    f53_summary: [],
  };
  const synced = syncDisbursementsFromVouchers(projects, vouchers, 2026, { mode: 'khv-sync', allowedSources: DEFAULT_REPORT_SOURCES, applyDc: true });
  assert.equal(synced.projects.find((p) => p.code === '8169700').tt26, 0);
  assert.equal(synced.projects.find((p) => p.code === '8195493').tt26, 15226.5825);
  assert.equal(synced.projects.find((p) => p.code === '8204161').tt26, 29292.665); // src=12 and C302 excluded!
  const gd4Svd = synced.projects.find((p) => p.unit === 'gd4' && p.code === '7928155');
  assert.equal(gd4Svd.tt26, 0); // routed to tt25 because shared KHV has only khv25!
  assert.equal(Number(gd4Svd.tt25.toFixed(4)), 25068.2061);

  const noDc = syncDisbursementsFromVouchers(projects, vouchers, 2026, { mode: 'khv-sync', allowedSources: DEFAULT_REPORT_SOURCES, applyDc: false });
  assert.equal(noDc.projects.find((p) => p.code === '8169700').tt26, 571.134);
  assert.equal(noDc.projects.find((p) => p.code === '8195493').tt26, 14655.4485);
});

test('v2.8: normalizeDashboardVisibility keeps known booleans, defaults missing/invalid keys to true, and strips unknown keys', () => {
  const def = normalizeDashboardVisibility(null);
  assert.deepEqual(def, DEFAULT_DASHBOARD_VISIBILITY);
  assert.equal(Object.keys(def).length, DASHBOARD_CHART_KEYS.length);

  const custom = normalizeDashboardVisibility({ stack: false, unitComp: false, heatmap: 'no', extraHack: false });
  assert.equal(custom.stack, false);
  assert.equal(custom.unitComp, false);
  assert.equal(custom.heatmap, true);
  assert.equal(custom.source, true);
  assert.equal('extraHack' in custom, false);
});

test('v2.8: computeUnitComparison attributes shared KHV to the unit where payment occurred without double-counting', () => {
  const appSrc = fs.readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
  const m = appSrc.match(/function computeUnitComparison\(\) \{[\s\S]*?\n\}/);
  assert.ok(m, 'computeUnitComparison must exist in public/app.js');
  const fn = new Function('state', 'TREASURY_UNIT_NAMES', 'projKey', `${m[0]}; return computeUnitComparison();`);
  const rows = fn(
    {
      projects: [
        { unit: 'nv1', code: '100', khv26: 1000, khv25: 0, tt26: 400, tt25: 0 },
        { unit: 'nv1', code: '200', khv26: 500, khv25: 100, tt26: 250, tt25: 0 },
        { unit: 'gd4', code: '200', khv26: 0, khv25: 0, tt26: 300, tt25: 100 },
        { unit: 'gd1', code: '300', khv26: 550, khv25: 0, tt26: 550, tt25: 0, linkedFromKhvLedger: true },
        { unit: 'nv1', code: '400', khv26: 200, khv25: 0, tt26: 0, tt25: 0 },
        { unit: 'gd2', code: '400', khv26: 0, khv25: 0, tt26: 0, tt25: 0 }, // no payment at gd2 -> KHV stays in nv1
        { unit: 'nv1', code: '500', khv26: 300, khv25: 0, tt26: 0, tt25: 0 },
        { unit: 'gd5', code: '500', khv26: 0, khv25: 0, tt26: 100, tt25: 0 },
        { unit: 'gd6', code: '500', khv26: 0, khv25: 0, tt26: 200, tt25: 0 },
      ],
      manualAdj: {},
    },
    { nv1: 'NV1', gd1: 'GD1', gd2: 'GD2', gd4: 'GD4', gd5: 'GD5', gd6: 'GD6' },
    (p) => `${p.unit}|${p.code}`
  );
  const byU = Object.fromEntries(rows.map((r) => [r.unit, r]));
  assert.equal(byU.nv1.khv, 1200);
  assert.equal(byU.nv1.tt, 400);
  assert.equal(byU.nv1.cnt, 2);
  assert.equal(byU.gd4.khv, 600);
  assert.equal(byU.gd4.tt, 400);
  assert.equal(byU.gd1.khv, 550);
  assert.equal(byU.gd2.khv, 0);
  assert.equal(byU.gd5.khv, 100);
  assert.equal(byU.gd6.khv, 200);
  assert.equal(rows.reduce((s, r) => s + r.khv, 0), 2650);
});

test('v2.9 consolidateProjectsByDisbursementUnit removes fake PGD investors, consolidates single-PGD duplicates, and honors explicit KHV unit', () => {
  assert.equal(isFakeUnitInvestor('PGD số 4 (Chưa gắn KHV)'), true);
  assert.equal(isFakeUnitInvestor('Đơn vị PGD số 4'), true);
  assert.equal(isFakeUnitInvestor('BQLDA ĐTXD công trình giao thông và nông nghiệp phía Bắc'), false);

  const raw = [
    { unit: 'nv1', code: '7975392', name: 'ODA Phía Bắc', investor: 'BQLDA phía Bắc', khv26: 1000, khv25: 200, khv26_dat: 0, khv26_khac: 1000, tt26: 500, tt25: 0, tt26_dat: 0, tt26_khac: 500, src: { oda: 500 } },
    { unit: 'gd4', code: '7975392', name: 'ODA Phía Bắc', investor: 'PGD số 4 (Chưa gắn KHV)', khv26: 0, khv25: 0, khv26_dat: 0, khv26_khac: 0, tt26: 600, tt25: 100, tt26_dat: 0, tt26_khac: 600, src: { oda: 600 }, outsideKhv: true },
    { unit: 'nv1', code: '8100001', name: 'DA Explicit Unit', investor: 'Sở Xây dựng', khv26: 300, khv25: 0, khv26_dat: 0, khv26_khac: 300, tt26: 0, tt25: 0, tt26_dat: 0, tt26_khac: 0, src: {} },
    { unit: 'gd7', code: '9999999', name: 'DA Unmatched', investor: 'Đơn vị PGD số 7', khv26: 0, khv25: 0, tt26: 50, tt25: 0, src: {} },
  ];
  const khvLedger = { rows: [{ code: '8100001', unit: 'gd8' }] };
  const { projects: res, mergedCount, cleanedInvestorCount } = consolidateProjectsByDisbursementUnit(raw, null, khvLedger, null);
  assert.equal(mergedCount, 1);
  assert.ok(cleanedInvestorCount >= 2);
  assert.equal(res.filter((p) => p.code === '7975392').length, 1);
  const oda = res.find((p) => p.code === '7975392');
  assert.equal(oda.unit, 'gd4');
  assert.equal(oda.investor, 'BQLDA phía Bắc');
  assert.equal(oda.khv26, 1000);
  assert.equal(oda.khv25, 200);
  assert.equal(oda.tt26, 600);
  assert.equal(oda.tt25, 100);
  assert.equal(oda.outsideKhv, false);

  const exp = res.find((p) => p.code === '8100001');
  assert.equal(exp.unit, 'gd8');

  const unm = res.find((p) => p.code === '9999999');
  assert.equal(unm.investor, 'Chưa xác định CĐT');
  assert.equal(res.some((p) => isFakeUnitInvestor(p.investor)), false);
});

test('v2.9 applyKhvKdLedgerToProjects updates khv25 from khvkd ledger and respects unit column', () => {
  const projects = [
    { unit: 'nv1', code: '8000001', name: 'DA A', investor: 'CĐT A', khv25: 0, khv26: 500, tt25: 0, tt26: 0, src: {} },
  ];
  const khvkdLedger = {
    decisions: [{ id: 'qd1', label: 'QĐ Kéo dài' }],
    rows: [
      { code: '8000001', name: 'DA A', investor: 'CĐT A', srcCode: '44', unit: '', total: 120.5 },
      { code: '8000002', name: 'DA B KD Only', investor: 'CĐT B', srcCode: '42', unit: 'gd4', total: 80 },
    ],
  };
  const { projects: out } = applyKhvKdLedgerToProjects(khvkdLedger, projects);
  const a = out.find((p) => p.code === '8000001');
  const b = out.find((p) => p.code === '8000002');
  assert.equal(a.khv25, 120.5);
  assert.equal(a.khv26, 500);
  assert.equal(b.unit, 'gd4');
  assert.equal(b.khv25, 80);
  assert.equal(b.khv26, 0);
});

test('v2.9 syncDisbursementsFromVouchers applies approved cross_year_decisions (tt26 / tt25 / skip)', () => {
  const dcRow = { u: 'nv1', c: '8169700', n: 'DA Test', y: '2025', type: 'DC', a: -571.13, s: ['', '', '2', '8169700', '', '', '', '', '2261', '44'] };
  const key = crossYearVoucherKey(dcRow);
  const baseProj = [{ unit: 'nv1', code: '8169700', name: 'DA Test', investor: 'CĐT A', khv25: 1000, khv26: 0, tt25: 0, tt26: 0, tt26_dat: 0, tt26_khac: 0, src: {} }];
  const vouchers = {
    c301_summary: [{ u: 'nv1', c: '8169700', n: 'DA Test', y: '2026', a: 571.13, s: ['8211', '9251', '2', '8169700', '', '', '', '', '2261', '44'] }],
    dc_rows: [],
    c205a_rows: [],
    cross_year_vouchers: [dcRow],
    cross_year_decisions: { [key]: { action: 'tt26', note: 'Ghi nhận giảm năm nay' } },
  };
  const r1 = syncDisbursementsFromVouchers(baseProj, vouchers, 2026, { mode: 'khv-sync' });
  const p1 = r1.projects.find((p) => p.code === '8169700');
  // Since khv25 > 0 and khv26 === 0, v2.7 khv25-only routing moves c301 2026 into tt25, while explicit tt26 decision applies to tt26
  assert.equal(p1.tt26, -571.13);

  const vouchers2 = { ...vouchers, cross_year_decisions: { [key]: { action: 'tt25', note: 'Ghi nhận giảm kéo dài' } } };
  const r2 = syncDisbursementsFromVouchers(baseProj, vouchers2, 2026, { mode: 'khv-sync' });
  const p2 = r2.projects.find((p) => p.code === '8169700');
  assert.equal(p2.tt25, 0); // 571.13 - 571.13 = 0
});

test('v2.10 compareProjectCodeAsc sorts coded projects ascending numerically and places uncoded projects at the end', () => {
  const arr = [
    { code: '', name: 'Dự án B chưa mã' },
    { code: '8194062', name: 'DA 819' },
    { code: '7004692', name: 'DA 700' },
    { code: '', name: 'Dự án A chưa mã' },
    { code: '8057549', name: 'DA 805' },
  ];
  const sorted = [...arr].sort(compareProjectCodeAsc);
  assert.deepEqual(sorted.map((x) => x.code || x.name), ['7004692', '8057549', '8194062', 'Dự án A chưa mã', 'Dự án B chưa mã']);
});

test('v2.11 diffVoucherLedger & applyVoucherLedgerMerge handle DTKB new dates (CT or HT), past-date suggestions, cumulative missing, and incremental period uploads', () => {
  const existing = [
    { sheet: 'C301', u: 'nv1', soCT: 'CT01', maHoSo: 'H1', ngayCT: '2026-01-15', ngayHT: '2026-01-16', c: '8000001', n: 'DA 1', hmTm: 'HM1', s: ['8211', '9251', '2', '8000001', '', '', '', '0', '2261', '44'], y: '2026', amtVnd: 100000000 },
    { sheet: 'C301', u: 'nv1', soCT: 'CT02', maHoSo: 'H2', ngayCT: '2026-12-20', ngayHT: '2026-12-20', c: '8000002', n: 'DA 2', hmTm: 'HM2', s: ['8211', '9251', '2', '8000002', '', '', '', '0', '2261', '44'], y: '2026', amtVnd: 200000000 },
  ];

  // Case 1: Cumulative upload with 1 matched, 1 new by ngayHT > maxNgayHT (even though ngayCT <= maxNgayCT), 2 past additions (1 DC recommended, 1 old C301), and 1 missing old (CT02 cancelled)
  const incomingCum = [
    existing[0], // matched
    { sheet: 'C301', u: 'nv1', soCT: 'CT03', maHoSo: 'H3', ngayCT: '2026-12-20', ngayHT: '2026-12-22', c: '8000003', n: 'DA 3', hmTm: 'HM3', s: ['8211', '9251', '2', '8000003', '', '', '', '0', '2261', '44'], y: '2026', amtVnd: 300000000 }, // NEW by ngayHT!
    { sheet: 'DC', u: 'nv1', soCT: 'DC01', maHoSo: 'H4', ngayCT: '2026-12-10', ngayHT: '2026-12-11', c: '8000001', n: 'DA 1', hmTm: 'HM1', s: ['8211', '9251', '2', '8000001', '', '', '', '0', '2261', '44'], y: '2026', amtVnd: -50000000 }, // PAST recommended (DC)
    { sheet: 'C301', u: 'nv1', soCT: 'CT99', maHoSo: 'H9', ngayCT: '2026-06-01', ngayHT: '2026-06-01', c: '8000001', n: 'DA 1', hmTm: 'HM1', s: ['8211', '9251', '2', '8000001', '', '', '', '0', '2261', '44'], y: '2026', amtVnd: 40000000 }, // PAST other (not recommended)
  ];
  const d1 = diffVoucherLedger(existing, incomingCum);
  assert.equal(d1.unitMeta.nv1.isCumulative, true);
  assert.equal(d1.matchedCount, 1);
  assert.equal(d1.newRows.length, 1);
  assert.equal(d1.newRows[0].soCT, 'CT03');
  assert.equal(d1.pastAdditions.length, 2);
  assert.equal(d1.pastAdditions.find((x) => x.soCT === 'DC01').recommended, true);
  assert.equal(d1.pastAdditions.find((x) => x.soCT === 'CT99').recommended, false);
  assert.equal(d1.missingOld.length, 1);
  assert.equal(d1.missingOld[0].soCT, 'CT02');

  // Approve only DC01, keep CT02 (do NOT remove missing)
  const m1 = applyVoucherLedgerMerge(existing, d1, {
    approvePastKeys: [d1.pastAdditions.find((x) => x.soCT === 'DC01').vKey],
    removeMissingKeys: [],
  });
  assert.equal(m1.stats.totalCount, 4); // CT01 + CT02 + CT03 + DC01
  assert.equal(m1.watermarks.nv1.maxNgayHT, '2026-12-22');
  const agg = aggregateDtkbVouchers(m1.rows);
  assert.equal(agg.c301Summary.length, 3);
  assert.equal(agg.dcRows.length, 1);

  // Case 2: Incremental period upload (only Dec 25..31) -> must NOT flag Jan/Dec20 rows as missingOld!
  const incomingInc = [
    { sheet: 'C301', u: 'nv1', soCT: 'CT04', maHoSo: 'H5', ngayCT: '2026-12-28', ngayHT: '2026-12-28', c: '8000004', n: 'DA 4', hmTm: 'HM4', s: ['8211', '9251', '2', '8000004', '', '', '', '0', '2261', '44'], y: '2026', amtVnd: 150000000 },
  ];
  const d2 = diffVoucherLedger(m1.rows, incomingInc, m1.watermarks);
  assert.equal(d2.unitMeta.nv1.isCumulative, false);
  assert.equal(d2.missingOld.length, 0);
  assert.equal(d2.newRows.length, 1);
});

test('v2.11 diffVoucherLedger & aggregateGdnVouchers support GDN 9.5 (sources 53/54) incremental updates', () => {
  const existingGdn = [
    { sheet: 'GDN', u: 'gd4', maHoSo: 'G1', soCT: 'GDN01', ngayCT: '2026-03-10', ngayHT: '2026-03-12', c: '7975392', n: 'ODA', cap: '2', t: '53', y: '2026', amtVnd: 50000000000, a: 50000 },
  ];
  const incomingGdn = [
    existingGdn[0],
    { sheet: 'GDN', u: 'gd4', maHoSo: 'G2', soCT: 'GDN02', ngayCT: '2026-12-15', ngayHT: '2026-12-16', c: '7975392', n: 'ODA', cap: '2', t: '54', y: '2026', amtVnd: 12000000000, a: 12000 },
    { sheet: 'GDN', u: 'gd4', maHoSo: 'G3', soCT: 'GDN00', ngayCT: '2026-02-05', ngayHT: '2026-02-06', c: '7975392', n: 'ODA', cap: '2', t: '53', y: '2026', amtVnd: 5000000000, a: 5000 }, // past!
  ];
  const d = diffVoucherLedger(existingGdn, incomingGdn);
  assert.equal(d.matchedCount, 1);
  assert.equal(d.newRows.length, 1);
  assert.equal(d.pastAdditions.length, 1);
  const m = applyVoucherLedgerMerge(existingGdn, d, { approvePastKeys: [d.pastAdditions[0].vKey] });
  const f53 = aggregateGdnVouchers(m.rows);
  assert.equal(f53.find((x) => x.t === '53').a, 55000);
  assert.equal(f53.find((x) => x.t === '54').a, 12000);
});

test('v2.14 syncDisbursementsFromVouchers honors explicit accept/skip/delete on same-year & cross-year DC/C205a (including non-NV1) without double-counting', () => {
  const dcSame = { u: 'gd4', c: '7783705', n: 'DA GD4', y: '2026', a: -4000, s: ['1713', '9251', '2', '7783705', '', '', '', '0', '2271', '44'] };
  const dcPrev = { u: 'gd4', c: '7783705', n: 'DA GD4', y: '2025', a: 39620.5, s: ['1713', '9251', '2', '7783705', '', '', '', '0', '2271', '43'] };
  const c205Same = { u: 'gd4', c: '7783705', n: 'DA GD4', y: '2026', a: 50, s: ['1713', '9251', '2', '7783705', '', '', '', '0', '2271', '44'] };
  const kDcSame = crossYearVoucherKey({ ...dcSame, kind: 'DC' });
  const kDcPrev = crossYearVoucherKey({ ...dcPrev, kind: 'DC' });
  const kC205Same = crossYearVoucherKey({ ...c205Same, kind: 'C205a' });

  const baseProj = [{ unit: 'gd4', code: '7783705', name: 'DA GD4', investor: 'Ban Bắc', khv25: 581134, khv26: 10000, tt25: 0, tt26: 0, tt26_dat: 0, tt26_khac: 0, src: {} }];
  const baseVouchers = {
    c301_summary: [{ u: 'gd4', c: '7783705', n: 'DA GD4', y: '2026', a: 5000, s: ['8211', '9251', '2', '7783705', '', '', '', '0', '2271', '44'] }],
    dc_rows: [dcSame, dcPrev],
    c205a_rows: [c205Same],
    cross_year_vouchers: [{ ...dcPrev, kind: 'DC', voucherYear: '2025', srcCode: '43' }],
    cross_year_decisions: {
      [kDcPrev]: { action: 'tt25', note: 'Chấp nhận vào KHVKD (không cộng trùng 2 lần)' },
      [kDcSame]: { action: 'skip', note: 'Không tính DC âm 2026' },
      [kC205Same]: { action: 'delete', note: 'Xóa hẳn C205a 2026' },
    },
  };
  const r = syncDisbursementsFromVouchers(baseProj, baseVouchers, 2026, { mode: 'khv-sync' });
  const p = r.projects.find((x) => x.code === '7783705');
  assert.equal(p.tt26, 5000);
  assert.equal(p.tt25, 39620.5);
});

test('v2.15 deleting sole C205a voucher resets stale tt26 to 0 and prunes orphan 0/0/0/0 project while preserving manualDisb projects', () => {
  const projs = [
    { unit: 'nv1', code: '7981390', name: 'Di tich La Bang', investor: 'Chưa phân loại CĐT', khv26: 0, khv25: 0, tt26: -0.208, tt25: 0, tt26_dat: -0.208, tt26_khac: 0, src: { dat: -0.208 } },
    { unit: 'nv1', code: '8181721', name: 'DA Thu cong', investor: 'CĐT A', khv26: 2000, khv25: 0, tt26: 1017.51, tt25: 0, manualDisb: true, src: {} },
  ];
  const emptyVouchers = { c301_summary: [], dc_rows: [], c205a_rows: [], cross_year_vouchers: [], cross_year_decisions: {} };
  const vSync = syncDisbursementsFromVouchers(projs, emptyVouchers, 2026, { mode: 'publish-dtkb' });
  assert.equal(vSync.resetCount, 1);
  assert.equal(vSync.projects.find((x) => x.code === '7981390').tt26, 0);
  assert.equal(vSync.projects.find((x) => x.code === '8181721').tt26, 1017.51);

  const khvLedger = { rows: [{ code: '8181721', total: 2000 }] };
  const cons = consolidateProjectsByDisbursementUnit(vSync.projects, emptyVouchers, khvLedger, null);
  assert.equal(cons.prunedCount, 1);
  assert.equal(cons.projects.find((x) => x.code === '7981390'), undefined);
  assert.equal(cons.projects.find((x) => x.code === '8181721').tt26, 1017.51);
});

test('v2.17 RBAC unit scoping restricts non-NV1 leader/aggregator and all specialists to assigned units, while NV1 leader/aggregator sees ALL', () => {
  const users = normalizeUsersList({
    users: [
      { email: 'ld.gd4@test.vn', role: 'leader', units: ['gd4'] },
      { email: 'th.nv3@test.vn', role: 'aggregator', units: ['nv3'], allowedUploads: ['dtkb'] },
      { email: 'ld.nv1@test.vn', role: 'leader', units: ['nv1'] },
      { email: 'th.nv1@test.vn', role: 'aggregator', units: ['nv1'], allowedUploads: ['khv', 'dtkb'] },
      { email: 'cv.nv1@test.vn', role: 'specialist', units: ['nv1'] },
    ],
  });
  assert.deepEqual(users.find((u) => u.email === 'ld.gd4@test.vn').units, ['gd4']);
  assert.deepEqual(users.find((u) => u.email === 'th.nv3@test.vn').units, ['nv3']);

  const merged = {
    meta: { fiscal_year: 2026 },
    investors_order: ['CĐT A', 'CĐT B', 'CĐT C'],
    projects: [
      { unit: 'nv1', code: '1000001', name: 'DA NV1', investor: 'CĐT A', khv26: 100, tt26: 50, khv25: 0, tt25: 0, src: {} },
      { unit: 'nv3', code: '1000002', name: 'DA NV3', investor: 'CĐT B', khv26: 200, tt26: 80, khv25: 0, tt25: 0, src: {} },
      { unit: 'gd4', code: '1000003', name: 'DA GD4', investor: 'CĐT C', khv26: 300, tt26: 90, khv25: 0, tt25: 0, src: {} },
    ],
    c301_summary: [], c302_rows: [], c205a_rows: [], dc_rows: [], cross_year_vouchers: [], f53_summary: [],
    advance_summary: [], advance_groups: [], thbc: {}, compareNotes: {}, tabmis: { secret: 1 },
  };

  // Lãnh đạo PGD 4 -> chỉ thấy PGD 4
  const sLdGd4 = scopeDatasetForUser(merged, { isLeader: true, units: ['gd4'], allowedTabs: ['dashboard', 'reports', 'advances', 'docs'] });
  assert.deepEqual(sLdGd4.projects.map((p) => p.unit), ['gd4']);
  assert.deepEqual(sLdGd4.meta.units.map((u) => u.id), ['gd4']);

  // Tổng hợp NV 3 -> chỉ thấy NV 3
  const sThNv3 = scopeDatasetForUser(merged, { isAggregator: true, units: ['nv3'] });
  assert.deepEqual(sThNv3.projects.map((p) => p.unit), ['nv3']);
  assert.deepEqual(sThNv3.meta.units.map((u) => u.id), ['nv3']);

  // Chuyên viên NV 1 -> chỉ thấy NV 1
  const sCvNv1 = scopeDatasetForUser(merged, { isSpecialist: true, units: ['nv1'] });
  assert.deepEqual(sCvNv1.projects.map((p) => p.unit), ['nv1']);

  // Lãnh đạo NV 1 & Tổng hợp NV 1 -> thấy toàn bộ (nv1 + nv3 + gd4)
  const sLdNv1 = scopeDatasetForUser(merged, { isLeader: true, units: ['nv1'], allowedTabs: ['dashboard', 'reports', 'advances', 'docs'] });
  assert.equal(sLdNv1.projects.length, 3);
  const sThNv1 = scopeDatasetForUser(merged, { isAggregator: true, units: ['nv1'] });
  assert.equal(sThNv1.projects.length, 3);
});

test('v2.18 processTabmisFiles parses both standard .tsv and HTML-wrapped line-broken .txt (with empty 12th segment, all cap levels, and balance check)', () => {
  // 1. Standard TSV with BOM, cap=2 and cap=4, and empty 12th segment (...43.)
  const tsvText = '\uFEFF' + [
    'Tài khoản\tD.toán\tCam kết chi\tThực tế\tSố dư DT',
    '01.8211.9251.2.8194062.19.599.292.00000.2261.43.\t1000000000\t50000000\t400000000\t550000000',
    '01.8211.9251.4.8194062.19.599.292.00000.2261.44.000\t0\t0\t120000000\t-120000000',
  ].join('\n');

  // 2. HTML/MSHTML-wrapped 8211.txt with line-wrapped numbers, &nbsp;, and empty 12th segment
  const htmlTxt = `<!DOCTYPE html><html><head><style>.x{color:red}</style></head><body>
    <table>
      <tr><td>Ngân quỹ Hiện tại (VND): Tài khoản</td><td>D.toán</td><td>CKC</td><td>Thực tế</td><td>Số dư DT</td></tr>
      <tr>
        <td>01.8211.9301.2.7783705.19.599.292.00000.2271.43.</td>
        <td>0&nbsp;</td>
        <td>
          25,000,000
        </td>
        <td>
          300,000,000
        </td>
        <td>-325,000,000</td>
      </tr>
      <tr>
        <td>01.1713.9251.2.7783705.19.599.292.00000.2271.44.000</td>
        <td>0</td><td>0</td><td>100000000</td><td>-99999000</td>
      </tr>
    </table>
  </body></html>`;

  const res = processTabmisFiles([
    { originalname: '8211_std.tsv', buffer: Buffer.from(tsvText, 'utf8') },
    { originalname: '8211.txt', buffer: Buffer.from(htmlTxt, 'utf8') },
  ]);

  assert.equal(res.totalRows, 4);
  assert.equal(res.nonZeroRows, 4);
  // Row 4 has (0 - 0 - 100,000,000) - (-99,999,000) = -1,000 (> 1) => 1 mismatch flagged
  assert.equal(res.balanceMismatchCount, 1);
  // Both cap=2 and cap=4 preserved on 8194062
  assert.equal(res.byProject['8194062'].byCap['2'].a8211, 400000000);
  assert.equal(res.byProject['8194062'].byCap['4'].a8211, 120000000);
  // HTML-wrapped 7783705 parsed accurately under gd4 (2271)
  assert.equal(res.byUnitProject['gd4|7783705'].vnd.a8211, 300000000);
  assert.equal(res.byUnitProject['gd4|7783705'].vnd.a1713, 100000000);
  assert.equal(res.byUnitProject['gd4|7783705'].vnd.ckc, 25000000);
  assert.ok(res.xlsxBase64 && res.xlsxBase64.length > 100);
});

test('v2.19 processTabmisFiles includes 1417 (advance) and 8957 (payment) in ODA formulas and odaByProject', () => {
  const tsv = [
    'Tài khoản\tD.toán\tCKC\tThực tế\tSố dư DT',
    '01.1466.9301.2.7975392.19.599.292.00000.2261.54.000\t0\t0\t-100000000\t100000000',
    '01.1417.9301.2.7975392.19.599.292.00000.2261.54.000\t0\t0\t250000000\t-250000000',
    '01.8957.9301.2.7975392.19.599.292.00000.2261.54.000\t0\t0\t400000000\t-400000000',
  ].join('\n');
  const res = processTabmisFiles([{ originalname: 'oda_1417_8957.tsv', buffer: Buffer.from(tsv, 'utf8') }]);
  const v = res.byProject['7975392'].vnd;
  assert.equal(v.a1466, -100000000);
  assert.equal(v.a1417, 250000000);
  assert.equal(v.a8957, 400000000);
  assert.equal(v.newAdvOda, 150000000); // 250M - |100M|
  assert.equal(v.totalOda, 550000000);  // 400M + 150M
  assert.equal(v.totalTt, 550000000);
  assert.equal(res.odaByProject['nv1|7975392|54'].vnd.totalOda, 550000000);
});

test('v2.20 aggregateDtkbVouchers includes only Tạm ứng & Thanh toán in DC disbursement and excludes Thu hồi tạm ứng', () => {
  assert.equal(isDcDisbursementLoai('Tạm ứng'), true);
  assert.equal(isDcDisbursementLoai('Thanh toán KLHT'), true);
  assert.equal(isDcDisbursementLoai('Thu hồi tạm ứng'), false);
  assert.equal(isDcDisbursementLoai('Thu hồi KHV ứng'), false);
  assert.equal(isDcDisbursementLoai(''), true);

  const vouchers = [
    { sheet: 'C301', u: 'gd4', c: '7928155', n: 'SVD', s: ['8211', '9301', '2', '7928155', '', '', '', '0', '2271', '49'], y: '2025', amtVnd: 22115741250 },
    { sheet: 'C301', u: 'gd4', c: '7928155', n: 'SVD', s: ['8211', '9301', '2', '7928155', '', '', '', '0', '2271', '42'], y: '2025', amtVnd: 6872000000 },
    { sheet: 'C301', u: 'gd4', c: '7928155', n: 'SVD', s: ['8211', '9301', '2', '7928155', '', '', '', '0', '2271', '44'], y: '2025', amtVnd: 2118000000 },
    { sheet: 'C301', u: 'gd4', c: '7928155', n: 'SVD', s: ['1713', '9251', '2', '7928155', '', '', '', '0', '2271', '44'], y: '2026', amtVnd: 1217258750 },
    { sheet: 'DC', u: 'gd4', c: '7928155', n: 'SVD', s: ['1713', '9251', '2', '7928155', '', '', '', '0', '2271', '44'], y: '2026', loai: 'Thu hồi tạm ứng', amtVnd: -1217258750 },
    { sheet: 'DC', u: 'gd4', c: '7928155', n: 'SVD', s: ['1713', '9251', '2', '7928155', '', '', '', '0', '2271', '44'], y: '2026', loai: 'Tạm ứng', amtVnd: -1217258750 },
    { sheet: 'DC', u: 'gd4', c: '7928155', n: 'SVD', s: ['8211', '9251', '2', '7928155', '', '', '', '0', '2271', '49'], y: '2025', loai: 'Thanh toán KLHT', amtVnd: 1217258750 },
  ];
  const agg = aggregateDtkbVouchers(vouchers);
  assert.equal(agg.dcExcludedCount, 1);
  assert.equal(agg.dcRows.length, 2);
  const proj = [{ unit: 'gd4', code: '7928155', name: 'SVD', investor: 'Ban Bắc', khv25: 32323, khv26: 0, tt25: 0, tt26: 0, src: {} }];
  const synced = syncDisbursementsFromVouchers(proj, { c301_summary: agg.c301Summary, dc_rows: agg.dcRows, c205a_rows: [], cross_year_vouchers: [], cross_year_decisions: {} }, 2026, { mode: 'publish-dtkb' });
  const p = synced.projects[0];
  assert.equal(p.tt25, 32323);
  assert.equal(p.tt26, 0);
  assert.equal(p.src.dat, 2118);
  assert.equal(p.src.duphong, 23333);
  assert.equal(p.src.xdcb, 6872);
});



