import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  buildAdvanceDedupKey,
  parseAdvancesV6Workbook,
  applyDtkbToAdvances,
  computePurgeEligibility,
  deriveAdvanceSummaryFromGroups,
  classifyTabmisVariance,
} from '../lib/processors.js';

const V6_PATH = '/home/antigravity/.gemini/jetski/brain/v1/default/jetski_remote_agents_3p_devbox/4d1cdd28-57a2-48bc-a02b-97d1e359f2a4/scratch/tong_hop_du_tam_ung_v6.xlsm';

test('buildAdvanceDedupKey includes maNDKT and nguon to prevent false collisions', () => {
  const k1 = buildAdvanceDedupKey({ soCT: '250225_7807224_2261006', maDA: '7807224', hmTm: 'HM_7807224_004.001', maNDKT: '9401', nguon: '44', amt: 600000000 });
  const k2 = buildAdvanceDedupKey({ soCT: '250225_7807224_2261006', maDA: '7807224', hmTm: 'HM_7807224_004.001', maNDKT: '9402', nguon: '44', amt: 600000000 });
  assert.notEqual(k1, k2);
});

test('classifyTabmisVariance enforces exact 0 VND tolerance and flags tiny rounding separately', () => {
  assert.equal(classifyTabmisVariance(1000000, 1000000, 0).status, 'EXACT');
  assert.equal(classifyTabmisVariance(1000000, 1000500, 0).status, 'ROUNDING');
  assert.equal(classifyTabmisVariance(0, 739938104, 739938104).suggestedCategory, 'A');
  assert.equal(classifyTabmisVariance(1000000, 5000000, 0).status, 'UNEXPLAINED');
  assert.equal(classifyTabmisVariance(1000000, 5000000, 0, 'C').status, 'EXPLAINED');
});

test('applyDtkbToAdvances enforces NV1-only, ngayCT cutoff, dedup, C205a advance-only, signed C302 reversal, missing HM-TM, unmatched year, and DC review', () => {
  const baseState = {
    baseline: { refDate: '2026-12-07', maxVoucherDate: '2026-12-04', totalOpenVnd: 1000 },
    groups: [
      {
        id: 'nv1||HM_7900001_001.001||9251',
        unit: 'nv1',
        maDA: '7900001',
        tenDA: 'Dự án mẫu',
        hmTm: 'HM_7900001_001.001',
        maNDKT: '9251',
        investor: 'CĐT A',
        is9251: true,
        baselineTu: 1000,
        baselineHu: 0,
        baselineNt: 0,
        baselineDu: 1000,
        newTu: 0,
        newHu: 0,
        newNt: 0,
        newDc: 0,
        settledAt: null,
        sources: { '42': 1000 },
        lots: [{ date: '2026-01-10', namKHV: '2026', amt: 1000, origAmt: 1000, nguon: '42', soCT: 'CT_OLD', source: 'baseline' }],
      },
    ],
    pendingReview: { missingHmTm: [], unmatchedYear: [], dcPending: [] },
    investorOverrides: {},
    auditEvents: [],
  };

  const dupKey = buildAdvanceDedupKey({ soCT: 'CT_DUP', maDA: '7900001', hmTm: 'HM_7900001_001.001', maNDKT: '9251', nguon: '42', amt: 50 });

  const vouchers = [
    // Non-NV1 ignored
    { sheet: 'C301', u: 'gd4', soCT: 'CT_GD4', ngayCT: '2026-12-10', maDA: '7900001', tenDA: 'DA', hmTm: 'HM_7900001_001.001', maNDKT: '9251', tk: '1713', nguon: '42', namKHV: '2026', loai: 'Tạm ứng', amtVnd: 500 },
    // Before/on cutoff ignored
    { sheet: 'C301', u: 'nv1', soCT: 'CT_EARLY', ngayCT: '2026-12-04', maDA: '7900001', tenDA: 'DA', hmTm: 'HM_7900001_001.001', maNDKT: '9251', tk: '1713', nguon: '42', namKHV: '2026', loai: 'Tạm ứng', amtVnd: 500 },
    // Duplicate ignored
    { sheet: 'C301', u: 'nv1', soCT: 'CT_DUP', ngayCT: '2026-12-06', maDA: '7900001', tenDA: 'DA', hmTm: 'HM_7900001_001.001', maNDKT: '9251', tk: '1713', nguon: '42', namKHV: '2026', loai: 'Tạm ứng', amtVnd: 50 },
    // Valid C301 TU (+200)
    { sheet: 'C301', u: 'nv1', soCT: 'CT_TU1', ngayCT: '2026-12-10', maDA: '7900001', tenDA: 'Dự án mẫu', hmTm: 'HM_7900001_001.001', maNDKT: '9251', tk: '1713', nguon: '44', namKHV: '2026', loai: 'Tạm ứng', amtVnd: 200 },
    // Valid C302 HU (+300 reduces)
    { sheet: 'C302', u: 'nv1', soCT: 'CT_HU1', ngayCT: '2026-12-11', maDA: '7900001', tenDA: 'Dự án mẫu', hmTm: 'HM_7900001_001.001', maNDKT: '9251', tk: '8211', nguon: '42', namKHV: '2026', loai: '', amtVnd: 300 },
    // Negative C302 reversal (-100 restores balance, NOT Math.abs!)
    { sheet: 'C302', u: 'nv1', soCT: 'CT_HU_REV', ngayCT: '2026-12-12', maDA: '7900001', tenDA: 'Dự án mẫu', hmTm: 'HM_7900001_001.001', maNDKT: '9251', tk: '8211', nguon: '42', namKHV: '2026', loai: '', amtVnd: -100 },
    // C205a Thực chi ignored
    { sheet: 'C205a', u: 'nv1', soCT: 'CT_NT_TC', ngayCT: '2026-12-12', maDA: '7900001', tenDA: 'Dự án mẫu', hmTm: 'HM_7900001_001.001', maNDKT: '9251', tk: '8211', nguon: '42', namKHV: '2026', loai: 'Thực chi', amtVnd: 400 },
    // C205a Tạm ứng accepted (+50 reduces)
    { sheet: 'C205a', u: 'nv1', soCT: 'CT_NT_TU', ngayCT: '2026-12-13', maDA: '7900001', tenDA: 'Dự án mẫu', hmTm: 'HM_7900001_001.001', maNDKT: '9251', tk: '1713', nguon: '42', namKHV: '2026', loai: 'Tạm ứng', amtVnd: 50 },
    // Missing HM-TM routed to review with suggestion
    { sheet: 'C302', u: 'nv1', soCT: 'CT_NOHM', ngayCT: '2026-12-14', maDA: '7900001', tenDA: 'Dự án mẫu', hmTm: '', maNDKT: '9251', tk: '8211', nguon: '42', namKHV: '2026', loai: '', amtVnd: 77 },
    // Unmatched year HU (namKHV 2023 != 2026)
    { sheet: 'C302', u: 'nv1', soCT: 'CT_BADYR', ngayCT: '2026-12-15', maDA: '7900001', tenDA: 'Dự án mẫu', hmTm: 'HM_7900001_001.001', maNDKT: '9251', tk: '8211', nguon: '42', namKHV: '2023', loai: '', amtVnd: 99 },
    // DC advance adjustment -> held for review
    { sheet: 'DC', u: 'nv1', soCT: 'CT_DC1', ngayCT: '2026-12-16', maDA: '7900001', tenDA: 'Dự án mẫu', hmTm: 'HM_7900001_001.001', maNDKT: '9251', tk: '1713', nguon: '42', namKHV: '2026', loai: 'Tạm ứng', amtVnd: -40 },
  ];

  const { nextState, preview } = applyDtkbToAdvances(baseState, vouchers, {
    fiscalYear: 2026,
    cutoffDate: '2026-12-04',
    auxDedupKeys: [dupKey],
  });

  const g = nextState.groups[0];
  assert.equal(g.newTu, 200);
  assert.equal(g.newHu, 200); // 300 - 100 reversal!
  assert.equal(g.newNt, 50);
  assert.equal(g.du, 950); // 1000 + 200 - 200 - 50
  assert.equal(preview.skippedDuplicates, 1);
  assert.equal(preview.missingHmTm.length, 1);
  assert.equal(preview.missingHmTm[0].suggestions[0].hmTm, 'HM_7900001_001.001');
  assert.equal(preview.unmatchedYear.length, 1);
  assert.equal(preview.dcPending.length, 1);
  assert.equal(preview.dcPending[0].amtVnd, -40);
});

test('computePurgeEligibility only flags entire 7-digit maDA zero for >= 365 days', () => {
  const groups = [
    { unit: 'nv1', maDA: '1111111', tenDA: 'A', hmTm: 'HM_1111111_001.001', maNDKT: '9251', du: 0, settledAt: '2025-12-01' },
    { unit: 'nv1', maDA: '1111111', tenDA: 'A', hmTm: 'HM_1111111_002.001', maNDKT: '9301', du: 0, settledAt: '2025-12-10' },
    { unit: 'nv1', maDA: '2222222', tenDA: 'B', hmTm: 'HM_2222222_001.001', maNDKT: '9251', du: 0, settledAt: '2025-01-01' },
    { unit: 'nv1', maDA: '2222222', tenDA: 'B', hmTm: 'HM_2222222_002.001', maNDKT: '9301', du: 100, settledAt: null },
    { unit: 'nv1', maDA: '3333333', tenDA: 'C', hmTm: 'HM_3333333_001.001', maNDKT: '9251', du: 0, settledAt: '2026-06-01' },
  ];
  const res = computePurgeEligibility(groups, '2026-12-27');
  const eligible = res.filter((x) => x.eligible).map((x) => x.maDA);
  assert.deepEqual(eligible, ['1111111']);
});

test('parseAdvancesV6Workbook matches real v6 xlsm TH and PHAN_LOAI_DU to exact 0 VND', { skip: !fs.existsSync(V6_PATH) }, () => {
  const res = parseAdvancesV6Workbook({ originalname: '1. Tong_hop_tam_ung_hoan_chinh-v6 - 7-12.xlsm', buffer: fs.readFileSync(V6_PATH) }, { fiscalYear: 2026 });
  assert.equal(res.baseline.refDate, '2026-12-07');
  assert.equal(res.baseline.maxVoucherDate, '2026-12-04');
  assert.equal(res.baseline.totalOpenVnd, 1438457341368);
  assert.equal(res.groups.length, 146);
  const openGroups = res.groups.filter((g) => g.baselineDu > 0);
  const zeroGroups = res.groups.filter((g) => g.baselineDu === 0);
  assert.equal(openGroups.length, 124);
  assert.equal(zeroGroups.length, 22);
  const lotSum = res.groups.reduce((s, g) => s + g.lots.reduce((a, l) => a + l.amt, 0), 0);
  assert.equal(lotSum, 1438457341368);
  assert.equal(res.aux.ntCount, 58);
  const derived = deriveAdvanceSummaryFromGroups(res.groups, '2026-12-07', 2026);
  assert.equal(derived.reduce((s, r) => s + r.du, 0), 1438457341368);
});
