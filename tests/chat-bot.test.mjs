import test from 'node:test';
import assert from 'node:assert/strict';
import {
  stripVietnameseTones,
  loadLegalDocsIndex,
  searchLegalDocs,
} from '../lib/legal-docs-index.js';
import {
  DEFAULT_SECURITY_POLICY,
  normalizeSecurityPolicy,
  getAvailableToolDeclarations,
  executeBotTool,
} from '../lib/bot-tools.js';

test('Task 1: stripVietnameseTones normalizes accented Vietnamese and đ/Đ', () => {
  assert.equal(
    stripVietnameseTones('Tạm ứng Đầu tư công - ĐBHC'),
    'tam ung dau tu cong - dbhc'
  );
  assert.equal(stripVietnameseTones('  Định   mức   9251  '), 'dinh muc 9251');
  assert.equal(stripVietnameseTones(null), '');
});

test('Task 1: searchLegalDocs indexes all 3 public/docs HTML files and returns relevant bounded excerpts', () => {
  const sections = loadLegalDocsIndex();
  assert.ok(Array.isArray(sections) && sections.length > 0, 'expected indexed legal sections');
  const keys = new Set(sections.map((s) => s.docKey));
  assert.deepEqual(Array.from(keys).sort(), ['cv3545', 'nd254', 'nd347']);

  for (const s of sections) {
    assert.ok(!/<script|<style|<section|<div/i.test(s.text), `residual HTML tag in ${s.docKey}/${s.sectionId}`);
    assert.ok(s.text.length > 0);
  }

  const res1 = searchLegalDocs('tạm ứng vốn đầu tư');
  assert.ok(res1.matches.length >= 1 && res1.matches.length <= 4);
  assert.ok(res1.matches.some((m) => m.docKey === 'nd254'), 'expected NĐ 254 match for tạm ứng vốn đầu tư');
  for (const m of res1.matches) {
    assert.ok(m.excerpt.length <= 1800, `excerpt exceeded 1800 chars (${m.excerpt.length})`);
    assert.ok(m.docTitle.length > 0);
    assert.ok(m.score > 0);
  }

  const res2 = searchLegalDocs('hạch toán', { doc: 'cv3545', limit: 2 });
  assert.ok(res2.matches.length >= 1 && res2.matches.length <= 2);
  assert.ok(res2.matches.every((m) => m.docKey === 'cv3545'));

  const res3 = searchLegalDocs('khong_ton_tai_xyz_999');
  assert.deepEqual(res3.matches, []);
  assert.equal(res3.totalMatches, 0);
});

function makeMockDataset() {
  return {
    meta: {
      fiscal_year: 2026,
      report_date: '2026-12-15',
      advance_ref_date: '2026-12-07',
      period_notes: {
        '2026-12-15': { commentary: 'Tiến độ giải ngân đạt khá.', recommendations: 'Đôn đốc CĐT chậm.' },
      },
      units: [
        { id: 'ALL', label: 'Thái Nguyên' },
        { id: 'nv1', label: 'NV 1' },
        { id: 'gd1', label: 'PGD 1' },
      ],
    },
    projects: [
      {
        code: '8181001',
        name: 'Đường vành đai V tỉnh Thái Nguyên',
        investor: 'Ban QLDA Giao thông',
        unit: 'nv1',
        khv26: 1000,
        tt26: 650,
        khv25: 200,
        tt25: 150,
      },
      {
        code: '8181002',
        name: 'Trường tiểu học Tân Lập',
        investor: 'UBND TP Thái Nguyên',
        unit: 'gd1',
        khv26: 500,
        tt26: 100,
        khv25: 0,
        tt25: 0,
      },
      {
        code: '8181003',
        name: 'Dự án ngoài KHV',
        investor: 'Ban QLDA Giao thông',
        unit: 'nv1',
        khv26: 0,
        tt26: 25,
        khv25: 0,
        tt25: 0,
        outsideKhv: true,
      },
    ],
    advance_baseline: { refDate: '2026-12-07' },
    advance_groups: [
      {
        id: 'g1',
        unit: 'nv1',
        maDA: '8181001',
        tenDA: 'Đường vành đai V tỉnh Thái Nguyên',
        hmTm: 'HM01',
        maNDKT: '9251',
        investor: 'Ban QLDA Giao thông',
        sources: { '42': 1500000000 },
        lots: [{ date: '2026-01-10', amt: 1500000000, namKHV: '2026' }],
      },
      {
        id: 'g2',
        unit: 'nv1',
        maDA: '8181002',
        tenDA: 'Trường tiểu học Tân Lập',
        hmTm: 'HM02',
        maNDKT: '9252',
        investor: 'UBND TP Thái Nguyên',
        sources: { '42': 0 },
        lots: [{ date: '2026-09-15', amt: 0, namKHV: '2026' }],
      },
      {
        id: 'g3',
        unit: 'gd1',
        maDA: '8181002',
        tenDA: 'Trường tiểu học Tân Lập',
        hmTm: 'HM03',
        maNDKT: '9252',
        investor: 'UBND TP Thái Nguyên',
        sources: { '44': 400000000 },
        lots: [{ date: '2026-10-20', amt: 400000000, namKHV: '2026' }],
      },
    ],
    thbc: {
      '8181001': { khv: 1200, tt: 790 },
      '8181002': { khv: 500, tt: 100 },
    },
    tabmis: {
      '8181001': { a1813: -100, a1713: 200, a8211: 700, totalTt: 800, ckc: 50 },
    },
  };
}

test('Task 2: getAvailableToolDeclarations enforces securityPolicy toggles and leader reconcile RBAC', () => {
  const admin = { email: 'admin@gmail.com', role: 'admin', isAdmin: true, allowedTabs: ['dashboard', 'reports', 'advances', 'reconcile', 'docs'] };
  const leaderNoRec = { email: 'ld@gmail.com', role: 'leader', isAdmin: false, isLeader: true, allowedTabs: ['dashboard', 'reports', 'advances', 'docs'] };
  const leaderWithRec = { email: 'ld2@gmail.com', role: 'leader', isAdmin: false, isLeader: true, allowedTabs: ['dashboard', 'reports', 'advances', 'reconcile', 'docs'] };

  const defPol = normalizeSecurityPolicy();
  assert.deepEqual(defPol, DEFAULT_SECURITY_POLICY);
  const adminDefNames = getAvailableToolDeclarations(admin, defPol).map((t) => t.name);
  assert.ok(!adminDefNames.includes('get_reconcile_summary'), 'default policy must omit reconcile');
  assert.equal(adminDefNames.length, 6);

  const allowRecPol = normalizeSecurityPolicy({ allowReconcile: true });
  assert.ok(!getAvailableToolDeclarations(leaderNoRec, allowRecPol).some((t) => t.name === 'get_reconcile_summary'));
  assert.ok(getAvailableToolDeclarations(leaderWithRec, allowRecPol).some((t) => t.name === 'get_reconcile_summary'));
  assert.ok(getAvailableToolDeclarations(admin, allowRecPol).some((t) => t.name === 'get_reconcile_summary'));

  const legalOnlyPol = normalizeSecurityPolicy({ allowDisbursement: false, allowAdvances: false, allowReconcile: false, allowLegalDocs: true });
  assert.deepEqual(
    getAvailableToolDeclarations(admin, legalOnlyPol).map((t) => t.name),
    ['search_legal_docs']
  );
});

test('Task 2: get_overview_kpi, search_projects, get_investor_summary, get_unit_comparison compute exact figures without #DIV/0! and keep CĐT separate from 11 disbursement units', async () => {
  const ds = makeMockDataset();
  const ctx = {
    boundUser: { email: 'admin@gmail.com', isAdmin: true, allowedTabs: ['dashboard', 'reports', 'advances', 'reconcile', 'docs'] },
    securityPolicy: normalizeSecurityPolicy(),
    defaultYear: 2026,
    loadDatasetForYear: async () => ({ year: 2026, dataset: ds, availableYears: [2026] }),
  };

  const kpi = await executeBotTool('get_overview_kpi', { year: 2026 }, ctx);
  assert.equal(kpi.totalKhvMillion, 1700);
  assert.equal(kpi.totalDisbursedMillion, 925);
  assert.equal(kpi.remainingMillion, 775);
  assert.equal(kpi.disbursementRatePct, 54.41);
  assert.match(kpi.latestPeriodNote.commentary, /Tiến độ giải ngân/);

  const zeroRes = await executeBotTool('search_projects', { filter: 'zero_khv' }, ctx);
  assert.equal(zeroRes.projects.length, 1);
  assert.equal(zeroRes.projects[0].code, '8181003');
  assert.equal(zeroRes.projects[0].pct, null);

  const searchRes = await executeBotTool('search_projects', { query: 'vanh dai', limit: 99 }, ctx);
  assert.equal(searchRes.projects.length, 1);
  assert.equal(searchRes.projects[0].code, '8181001');
  assert.equal(searchRes.appliedLimit, 20);

  const invRes = await executeBotTool('get_investor_summary', { investor: 'giao thong' }, ctx);
  assert.equal(invRes.investors.length, 1);
  assert.equal(invRes.investors[0].investor, 'Ban QLDA Giao thông');
  assert.equal(invRes.investors[0].projectCount, 2);
  assert.equal(invRes.investors[0].totalKhvMillion, 1200);

  const unitRes = await executeBotTool('get_unit_comparison', { year: 2026 }, ctx);
  assert.deepEqual(unitRes.units.map((u) => u.unitId), ['ALL', 'nv1', 'gd1']);
  assert.equal(unitRes.units[1].totalKhvMillion, 1200);
  assert.equal(unitRes.units[2].totalKhvMillion, 500);
});

test('Task 2: get_advances_report uses deriveAdvanceSummaryFromGroups with baseline refDate default and converts exact VND to Triệu đồng', async () => {
  const ds = makeMockDataset();
  const ctx = {
    boundUser: { email: 'admin@gmail.com', isAdmin: true, allowedTabs: ['dashboard', 'reports', 'advances', 'docs'] },
    securityPolicy: normalizeSecurityPolicy(),
    defaultYear: 2026,
    loadDatasetForYear: async () => ({ year: 2026, dataset: ds, availableYears: [2026] }),
  };

  const advDefault = await executeBotTool('get_advances_report', {}, ctx);
  assert.equal(advDefault.asOfDate, '2026-12-07');
  assert.equal(advDefault.totalOpenVnd, 1900000000);
  assert.equal(advDefault.totalOpenMillion, 1900);
  assert.equal(advDefault.openGroupCount, 2); // zero-balance g2 hidden
  assert.equal(advDefault.bucketsMillion.o9, 1500);
  assert.equal(advDefault.bucketsMillion.u3, 400);

  const advLater = await executeBotTool('get_advances_report', { asOfDate: '2027-06-01' }, ctx);
  assert.equal(advLater.asOfDate, '2027-06-01');
  assert.equal(advLater.bucketsMillion.u3, 0);
  assert.equal(advLater.bucketsMillion.m69, 400);
  assert.equal(advLater.bucketsMillion.o9, 1500);

  const adv9251 = await executeBotTool('get_advances_report', { ndkt9251Only: true }, ctx);
  assert.equal(adv9251.items.length, 1);
  assert.equal(adv9251.items[0].maNDKT, '9251');
});

test('Task 2: get_reconcile_summary hard-blocks Tabmis when blockTabmisAlways is true (even for Admin) and rejects unauthorized leader calls', async () => {
  const ds = makeMockDataset();
  const admin = { email: 'admin@gmail.com', isAdmin: true, allowedTabs: ['dashboard', 'reports', 'advances', 'reconcile', 'docs'] };
  const leaderNoRec = { email: 'ld@gmail.com', isAdmin: false, isLeader: true, allowedTabs: ['dashboard', 'reports', 'advances', 'docs'] };

  const blockedByPol = await executeBotTool('get_reconcile_summary', {}, {
    boundUser: admin,
    securityPolicy: normalizeSecurityPolicy({ allowReconcile: false }),
    defaultYear: 2026,
    loadDatasetForYear: async () => ({ year: 2026, dataset: ds, availableYears: [2026] }),
  });
  assert.equal(blockedByPol.blocked, true);

  const blockedLeader = await executeBotTool('get_reconcile_summary', {}, {
    boundUser: leaderNoRec,
    securityPolicy: normalizeSecurityPolicy({ allowReconcile: true }),
    defaultYear: 2026,
    loadDatasetForYear: async () => ({ year: 2026, dataset: ds, availableYears: [2026] }),
  });
  assert.equal(blockedLeader.blocked, true);

  const adminSafeRec = await executeBotTool('get_reconcile_summary', {}, {
    boundUser: admin,
    securityPolicy: normalizeSecurityPolicy({ allowReconcile: true, blockTabmisAlways: true }),
    defaultYear: 2026,
    loadDatasetForYear: async () => ({ year: 2026, dataset: ds, availableYears: [2026] }),
  });
  assert.equal(adminSafeRec.blocked, false);
  assert.equal(adminSafeRec.tabmisBlocked, true);
  assert.equal('tabmis' in adminSafeRec, false);
  assert.equal(adminSafeRec.discrepancies.length, 1);
  assert.equal(adminSafeRec.discrepancies[0].code, '8181001');
  assert.equal(adminSafeRec.discrepancies[0].diffDtkbMinusThbcMillion, 10);
});

