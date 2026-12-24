import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readXlsxWorkbook } from '../lib/xlsx-lite.js';
import {
  cleanText,
  parseNum,
  parseDateVN,
  fmtDateISO,
  layTenSheet,
  computeAdvanceAgingFromLots,
  classifySourceCode,
} from '../lib/processors.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const driveDir = '/home/antigravity/.gemini/jetski/brain/v1/default/jetski_remote_agents_3p_devbox/2b0734e4-c5f3-4fd0-86a6-e394db3f3c8a/scratch/drive';
const origSeedPath = '/home/antigravity/.gemini/jetski/brain/v1/default/jetski_remote_agents_3p_devbox/2b0734e4-c5f3-4fd0-86a6-e394db3f3c8a/scratch/cleaned/bcvdt_2026_seed.json';
const seedPath = path.join(rootDir, 'data', 'seed_raw', 'bcvdt_2026_seed.json');

const seed = JSON.parse(fs.readFileSync(origSeedPath, 'utf8'));
const fiscalYear = seed.meta.fiscal_year || 2026;
const refDateStr = seed.meta.advance_ref_date || '2026-12-24';
const refDate = parseDateVN(refDateStr) || new Date(fiscalYear, 11, 24);
const DEC_CUTOFF_ISO = '2026-11-30';

// Map project code -> investor (prefer non-empty NV1 investor first)
const codeToInv = {};
for (const p of seed.projects) {
  if (p.code && p.investor && !p.outsideKhv) codeToInv[p.code] = p.investor;
}
for (const p of seed.projects) {
  if (p.code && p.investor && !codeToInv[p.code]) codeToInv[p.code] = p.investor;
}

const codeToUnit = {};
for (const p of seed.projects) {
  if (p.code && p.unit && !codeToUnit[p.code]) codeToUnit[p.code] = p.unit;
}

const makeKey = (maDA, hmTm, namKHV, maNDKT, nguon) =>
  [cleanText(maDA), cleanText(hmTm), cleanText(namKHV), cleanText(maNDKT), cleanText(nguon).replace(/^0+/, '') || '0']
    .map((x) => x.toLowerCase())
    .join('||');

const makeDedupKey = (soCT, maDA, hmTm, amt) =>
  `${cleanText(soCT).toLowerCase()}|${cleanText(maDA).toLowerCase()}|${cleanText(hmTm).toLowerCase()}|${Math.round(amt)}`;

const unitListFromSeed = new Map(
  seed.advance_summary.map((a) => [makeKey(a.maDA, a.hmTm, a.namKHV, a.maNDKT, a.nguon), a.unit])
);

const groups = new Map();
const seenTU = new Set();

function addAdvanceLot(unit, maDA, tenDA, hmTm, namKHV, maNDKT, nguon, dateVal, amt, soCT = '', dedup = false) {
  if (amt <= 0) return false;
  const dk = makeDedupKey(soCT, maDA, hmTm, amt);
  if (dedup && seenTU.has(dk)) return false;
  seenTU.add(dk);

  const ng = cleanText(nguon).replace(/^0+/, '') || '0';
  const k = makeKey(maDA, hmTm, namKHV, maNDKT, ng);
  if (!groups.has(k)) {
    const code = cleanText(maDA);
    groups.set(k, {
      unit: unitListFromSeed.get(k) || unit || 'nv1',
      maDA: code,
      tenDA: cleanText(tenDA),
      hmTm: cleanText(hmTm),
      namKHV: cleanText(namKHV),
      maNDKT: cleanText(maNDKT),
      nguon: ng,
      investor: codeToInv[code] || 'Chưa xác định CĐT (ngoài KHV 2026)',
      items: [],
      cleared: 0,
    });
  }
  const dt = parseDateVN(dateVal) || refDate;
  groups.get(k).items.push({ date: dt, amt });
  return true;
}

// ---------- 1. PASS 0: BASE 30-11-2026 OPEN ADVANCES ----------
const advBasePath = path.join(driveDir, 'Data/DTKB/Du tam ung/So du tam ung con lai 30-11-2026.xlsx');
const wbBase = readXlsxWorkbook(fs.readFileSync(advBasePath));
const baseRows = (wbBase.sheets.TU || []).slice(1).map((r) => r.map((c) => c.v));
let baseCount = 0;
for (const r of baseRows) {
  const amt = parseNum(r[26]);
  const loai = cleanText(r[24]).toLowerCase();
  if (amt <= 0) continue;
  if (loai && !loai.includes('tạm ứng') && !loai.includes('tam ung')) continue;
  const maDA = cleanText(r[6]);
  if (addAdvanceLot(codeToUnit[maDA] || 'nv1', maDA, r[7], r[8], r[23], r[11], r[19], r[4], amt, r[2], false)) {
    baseCount++;
  }
}

// Collect Dec 2026 DTKB records across all 7 units first so Pass 1 (C301) ALWAYS precedes Pass 2 (C302/C205a)
const dtkbDir = path.join(driveDir, 'Data/DTKB/Chung tu');
const dtkbFiles = fs.readdirSync(dtkbDir).filter((f) => f.endsWith('.xlsx')).sort();
const delCols = [25, 22, 16, 14, 13, 10, 5, 2, 0];
const decAdvances = [];
const decRecoveries = [];

for (const fname of dtkbFiles) {
  const unitMatch = fname.toLowerCase().match(/(nv1|gd\d)/);
  const unit = unitMatch ? unitMatch[1] : 'nv1';
  const wb = readXlsxWorkbook(fs.readFileSync(path.join(dtkbDir, fname)));
  const matrix = (wb.sheets[wb.sheetNames[0]] || []).map((r) => r.map((c) => ({ ...c })));
  for (const row of matrix) {
    if (row[23] && row[23].v !== '') row[23].v = String(row[23].v).replace(/\./g, '');
    for (const ci of delCols) if (ci < row.length) row.splice(ci, 1);
  }
  if (matrix.length > 9) matrix.splice(9, 1);
  matrix.splice(0, Math.min(8, matrix.length));

  const splitRow = (r) => {
    const left = r.slice(0, 9).map((c) => (c ? c.v : ''));
    const mid = String(r[9]?.v ?? '').split('.');
    while (mid.length < 12) mid.push('');
    const out = [...left, ...mid.slice(0, 12), ...r.slice(10).map((c) => (c ? c.v : ''))];
    while (out.length < 28) out.push('');
    return out;
  };

  let curName = null;
  for (let i = 1; i < matrix.length; i++) {
    const row = matrix[i];
    const aTxt = String(row[0]?.v ?? '').trim();
    if (!aTxt) continue;
    const isBold = Boolean(row[0]?.bold);
    const colC = String(row[2]?.v ?? '').trim();
    const isHeader =
      (isBold && !/^\d+$/.test(aTxt)) ||
      (colC === '' && (aTxt.includes(' - ') || (aTxt.includes('(') && aTxt.includes(')')) || aTxt.toLowerCase().includes('điều chỉnh')));
    if (isHeader) {
      curName = layTenSheet(aTxt);
      continue;
    }
    const outRow = splitRow(row);
    const dt = parseDateVN(outRow[4]);
    const iso = dt ? fmtDateISO(dt) : '';
    if (!iso || iso <= DEC_CUTOFF_ISO) continue;
    const amt = parseNum(outRow[26]);
    const loai = cleanText(outRow[24]).toLowerCase();
    const rec = {
      unit,
      soCT: cleanText(outRow[2]),
      maDA: cleanText(outRow[6]),
      tenDA: cleanText(outRow[7]),
      hmTm: cleanText(outRow[8]),
      namKHV: cleanText(outRow[23]),
      maNDKT: cleanText(outRow[11]),
      nguon: cleanText(outRow[19]).replace(/^0+/, '') || '0',
      dt,
      amt,
    };
    if (curName === 'C301' && amt > 0 && (loai.includes('tạm ứng') || loai.includes('tam ung'))) {
      decAdvances.push(rec);
    } else if ((curName === 'C302' || curName === 'C205a') && Math.abs(amt) > 0) {
      decRecoveries.push(rec);
    }
  }
}

// PASS 1: Add Dec 2026 C301 advances (deduped against base rows)
let decAdded = 0;
for (const rec of decAdvances) {
  if (addAdvanceLot(rec.unit, rec.maDA, rec.tenDA, rec.hmTm, rec.namKHV, rec.maNDKT, rec.nguon, rec.dt, rec.amt, rec.soCT, true)) {
    decAdded++;
  }
}

// PASS 2: Apply Dec 2026 C302 / C205a recoveries
let decClearedCount = 0;
for (const rec of decRecoveries) {
  const k = makeKey(rec.maDA, rec.hmTm, rec.namKHV, rec.maNDKT, rec.nguon);
  if (groups.has(k)) {
    groups.get(k).cleared += Math.abs(rec.amt);
    decClearedCount++;
  }
}

const newAdvSummary = [];
for (const [k, g] of groups.entries()) {
  g.items.sort((a, b) => a.date - b.date);
  let cl = g.cleared;
  const tongTU = g.items.reduce((a, x) => a + x.amt, 0);
  const lots = [];
  for (const it of g.items) {
    let rem = it.amt;
    if (cl > 0) { const used = Math.min(rem, cl); rem -= used; cl -= used; }
    if (rem > 0.01) lots.push([fmtDateISO(it.date), Math.round(rem)]);
  }
  if (lots.length) {
    const aging = computeAdvanceAgingFromLots(lots, g.namKHV, refDate, fiscalYear);
    if (aging.du > 0.01) {
      newAdvSummary.push({
        unit: unitListFromSeed.get(k) || g.unit || 'nv1',
        maDA: g.maDA,
        tenDA: g.tenDA,
        hmTm: g.hmTm,
        namKHV: g.namKHV,
        maNDKT: g.maNDKT,
        nguon: g.nguon,
        investor: g.investor,
        tu: Math.round(tongTU),
        th: Math.round(g.cleared),
        lots,
        ...aging,
        is9251: g.maNDKT === '9251',
      });
    }
  }
}
newAdvSummary.sort((a, b) => b.du - a.du);

const oldTotal = seed.advance_summary.reduce((a, x) => a + x.du, 0);
const newTotal = newAdvSummary.reduce((a, x) => a + x.du, 0);
console.log('=== ADVANCE REBUILD COMPARISON ===');
console.log({
  baseRowsLoaded: baseCount,
  decAdded,
  decClearedCount,
  oldGroups: seed.advance_summary.length,
  newGroups: newAdvSummary.length,
  oldTotalVnd: oldTotal,
  newTotalVnd: newTotal,
  diffVnd: newTotal - oldTotal,
  diffPct: ((Math.abs(newTotal - oldTotal) / oldTotal) * 100).toFixed(6) + '%',
});

// Verify aging recomputation matches stored fields 100%
let lotMismatch = 0;
let agingMismatch = 0;
for (const a of newAdvSummary) {
  const lotSum = a.lots.reduce((s, l) => s + l[1], 0);
  if (Math.abs(lotSum - a.du) > 1) lotMismatch++;
  const recom = computeAdvanceAgingFromLots(a.lots, a.namKHV, refDate, fiscalYear);
  if (
    recom.u3 !== a.u3 || recom.m36c !== a.m36c || recom.m36p !== a.m36p ||
    recom.m69c !== a.m69c || recom.m69p !== a.m69p || recom.o9c !== a.o9c || recom.o9p !== a.o9p
  ) agingMismatch++;
}
console.log('Lot verification:', { lotMismatch, agingMismatch, missingInvestors: newAdvSummary.filter((x) => !x.investor).length });

// ---------- 2. RECONCILE PROJECT SOURCE SUMS (src.other) ----------
let fixedSrcCount = 0;
for (const p of seed.projects) {
  if (!p.src) p.src = {};
  const tt = (p.tt25 || 0) + (p.tt26 || 0);
  const srcSum = Object.values(p.src).reduce((a, b) => a + (Number(b) || 0), 0);
  const diff = Number((tt - srcSum).toFixed(6));
  if (Math.abs(diff) > 0.01) {
    p.src.other = Number(((p.src.other || 0) + diff).toFixed(6));
    fixedSrcCount++;
    console.log(`Reconciled src.other for ${p.unit}/${p.code}: diff=${diff}`);
  }
}

// Recompute NV1 source_breakdown including 'other'
const sb = { xdcb: 0, ht: 0, dat: 0, xoso: 0, duphong: 0, oda: 0, vaylai: 0, other: 0, ctmtqg: 0 };
for (const p of seed.projects.filter((x) => (x.unit || 'nv1') === 'nv1')) {
  for (const k of ['xdcb', 'ht', 'dat', 'xoso', 'duphong', 'oda', 'vaylai', 'other']) {
    if (p.src?.[k]) sb[k] = Number((sb[k] + p.src[k]).toFixed(4));
  }
}
sb.ctmtqg = Number(
  seed.c301_summary
    .filter((v) => (v.u || 'nv1') === 'nv1' && v.s?.[7] && !['0', '00', '000', '0000'].includes(v.s[7]))
    .reduce((a, v) => a + (Number(v.a) || 0), 0)
    .toFixed(4)
);

// Enrich snapshots with per-unit breakdown
const byUnitSnap = {};
const allUnits = ['nv1', 'gd1', 'gd2', 'gd4', 'gd5', 'gd6', 'gd7'];
for (const u of allUnits) {
  const up = seed.projects.filter((p) => (p.unit || 'nv1') === u);
  byUnitSnap[u] = {
    khv: Number(up.reduce((a, p) => a + p.khv25 + p.khv26, 0).toFixed(4)),
    tt: Number(up.reduce((a, p) => a + p.tt25 + p.tt26, 0).toFixed(4)),
  };
}
byUnitSnap.ALL = {
  khv: Number(seed.projects.reduce((a, p) => a + p.khv25 + p.khv26, 0).toFixed(4)),
  tt: Number(seed.projects.reduce((a, p) => a + p.tt25 + p.tt26, 0).toFixed(4)),
};
seed.snapshots = (seed.snapshots || []).map((s, i, arr) =>
  i === arr.length - 1 ? { ...s, byUnit: byUnitSnap } : s
);

seed.advance_summary = newAdvSummary;
seed.source_breakdown = sb;
seed.meta.advance_group_count = newAdvSummary.length;
seed.meta.advance_dec_added = decAdded;
seed.meta.period_notes = seed.meta.period_notes || {};

// Cross-check parity
let badDatKhacKhv = 0, badDatKhacTt = 0, badSrcMatch = 0;
for (const p of seed.projects) {
  if (Math.abs((p.khv26_dat + p.khv26_khac) - p.khv26) > 0.01) badDatKhacKhv++;
  if (Math.abs((p.tt26_dat + p.tt26_khac) - p.tt26) > 0.01) badDatKhacTt++;
  const ss = Object.values(p.src || {}).reduce((a, b) => a + b, 0);
  if (Math.abs(ss - (p.tt25 + p.tt26)) > 0.05) badSrcMatch++;
}
console.log('=== FINAL CROSS-CHECK ===');
console.log({ fixedSrcCount, badDatKhacKhv, badDatKhacTt, badSrcMatch });
console.log('Updated source_breakdown (NV1):', sb);
console.log('Chunk JSON sizes (KB):', {
  meta: (Buffer.byteLength(JSON.stringify({ meta: seed.meta, audit_stats: seed.audit_stats, seg_names: seed.seg_names, seg_values: seed.seg_values, investors_order: seed.investors_order, snapshots: seed.snapshots, source_breakdown: seed.source_breakdown })) / 1024).toFixed(1),
  projects: (Buffer.byteLength(JSON.stringify({ projects: seed.projects, khv_rows: seed.khv_rows })) / 1024).toFixed(1),
  vouchers: (Buffer.byteLength(JSON.stringify({ c301_summary: seed.c301_summary, c205a_rows: seed.c205a_rows, f53_summary: seed.f53_summary })) / 1024).toFixed(1),
  advances: (Buffer.byteLength(JSON.stringify({ advance_summary: seed.advance_summary })) / 1024).toFixed(1),
});

fs.writeFileSync(seedPath, JSON.stringify(seed), 'utf8');
console.log('Saved enriched seed dataset to', seedPath);
