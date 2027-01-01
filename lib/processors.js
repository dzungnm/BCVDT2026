import { readXlsxWorkbook, writeXlsxWorkbook } from './xlsx-lite.js';

export const UNIT_LABELS = {
  nv1: 'NV 1',
  nv3: 'NV 3',
  nv4: 'NV 4',
  gd1: 'PGD 1',
  gd2: 'PGD 2',
  gd3: 'PGD 3',
  gd4: 'PGD 4',
  gd5: 'PGD 5',
  gd6: 'PGD 6',
  gd7: 'PGD 7',
  gd8: 'PGD 8',
};

export const KBNN_UNIT_MAP = {
  '2261': 'nv1',
  '2267': 'gd1',
  '2266': 'gd2',
  '2264': 'gd3',
  '2271': 'gd4',
  '2272': 'gd5',
  '2273': 'gd6',
  '2274': 'gd7',
  '2275': 'gd8',
};

export function mapKbnnToUnit(kbnnCode) {
  const k = cleanText(kbnnCode).replace(/^0+/, '');
  return KBNN_UNIT_MAP[k] || 'unknown';
}

export function normalizeUnitCode(raw) {
  const s = cleanText(raw).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd');
  if (!s) return '';
  if (KBNN_UNIT_MAP[s.replace(/^0+/, '')]) return KBNN_UNIT_MAP[s.replace(/^0+/, '')];
  const mNv = s.match(/(?:^|[^a-z0-9])(?:nv|nghiep\s*vu)\s*([134])(?:[^0-9]|$)/);
  if (mNv) return `nv${mNv[1]}`;
  const mGd = s.match(/(?:^|[^a-z0-9])(?:pgd\s*(?:so\s*)?|gd)\s*([1-8])(?:[^0-9]|$)/);
  if (mGd) return `gd${mGd[1]}`;
  if (UNIT_LABELS[s]) return s;
  return '';
}

export function cleanText(v) {
  if (v === null || v === undefined) return '';
  return String(v).replace(/['’‘`"]/g, '').replace(/\s+/g, ' ').trim();
}

export function parseNum(v) {
  if (typeof v === 'number') return Number.isFinite(v) ? v : 0;
  if (v === null || v === undefined || v === '') return 0;
  let s = String(v).trim().replace(/\s+/g, '');
  if (/^-?\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, '');
  else s = s.replace(/,/g, '');
  const n = Number(s);
  return Number.isFinite(n) ? n : 0;
}

export function parseDateVN(v) {
  if (!v) return null;
  if (v instanceof Date && !Number.isNaN(v.getTime())) return v;
  const num = Number(v);
  if (Number.isFinite(num) && num > 20000 && num < 80000) {
    const utcDays = Math.floor(num - 25569);
    const d = new Date(utcDays * 86400 * 1000);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  const s = cleanText(v);
  const m = s.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/);
  if (m) {
    const d = new Date(Number(m[3]), Number(m[2]) - 1, Number(m[1]));
    return Number.isNaN(d.getTime()) ? null : d;
  }
  const iso = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (iso) {
    const d = new Date(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]));
    return Number.isNaN(d.getTime()) ? null : d;
  }
  return null;
}

export function normKey(s) {
  return String(s || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export const DEFAULT_REPORT_SOURCES = ['42', '43', '44', '45', '46', '49', '53', '54', '62', '63', '64', '65', '66', '69'];

export function classifySourceCode(code) {
  const c = cleanText(code).replace(/^0+/, '') || '';
  if (!c || c === '0') return '';
  if (c === '42' || c === '62') return 'xdcb';
  if (c === '43' || c === '63') return 'ht';
  if (c === '44' || c === '64') return 'dat';
  if (c === '45' || c === '65') return 'xoso';
  if (c === '46' || c === '66') return 'tpcp';
  if (c === '49' || c === '69') return 'duphong';
  if (c === '53') return 'oda';
  if (c === '54') return 'vaylai';
  return 'other';
}

export function buildDcReview(dcRows = [], fiscalYear = 2026, allowedSources = DEFAULT_REPORT_SOURCES, capFilter = '2') {
  const allowedSet = new Set((allowedSources || DEFAULT_REPORT_SOURCES).map((x) => cleanText(x).replace(/^0+/, '')).filter(Boolean));
  const yrStr = String(fiscalYear);
  const nonZero = (dcRows || []).filter((r) => Math.abs(Number(r?.a) || 0) > 1e-6);
  const byAbsAmt = new Map();
  for (const r of nonZero) {
    const key = `${r.u || 'nv1'}|${Math.round(Math.abs(Number(r.a) || 0) * 1000)}`;
    if (!byAbsAmt.has(key)) byAbsAmt.set(key, new Set());
    byAbsAmt.get(key).add(cleanText(r.c));
  }
  return nonZero.map((r) => {
    const cap = cleanText(r.s?.[2]);
    const src = cleanText(r.s?.[9]).replace(/^0+/, '') || '0';
    const y = cleanText(r.y);
    const a = Number(r.a) || 0;
    const flags = [];
    if (capFilter && cap && cap !== capFilter) flags.push('EXCLUDED_CAP');
    if (!allowedSet.has(src)) flags.push('EXCLUDED_SOURCE');
    if (y && y !== yrStr) flags.push('CROSS_YEAR_RECLASS');
    const pairKey = `${r.u || 'nv1'}|${Math.round(Math.abs(a) * 1000)}`;
    if ((byAbsAmt.get(pairKey)?.size || 0) > 1) flags.push('PROJECT_TRANSFER');
    return {
      u: r.u || 'nv1',
      c: cleanText(r.c),
      n: cleanText(r.n),
      cap,
      src,
      y,
      cnt: Number(r.cnt) || 1,
      a,
      flags,
      included: !flags.includes('EXCLUDED_CAP') && !flags.includes('EXCLUDED_SOURCE'),
    };
  });
}

export function fmtDateVN(d) {
  if (!d || !(d instanceof Date) || Number.isNaN(d.getTime())) return '';
  return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;
}

export function fmtDateISO(d) {
  if (!d || !(d instanceof Date) || Number.isNaN(d.getTime())) return '';
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function tinhSoThang(d1, d2) {
  if (!d1 || !d2) return 0;
  let m = (d2.getFullYear() - d1.getFullYear()) * 12 + (d2.getMonth() - d1.getMonth());
  if (d2.getDate() < d1.getDate()) m -= 1;
  return Math.max(0, m);
}

export function computeAdvanceAgingFromLots(lots, namKHV, refDate, fiscalYear) {
  const ref = refDate instanceof Date ? refDate : parseDateVN(refDate) || new Date(fiscalYear, 11, 24);
  const isCur = String(namKHV || '').trim() === String(fiscalYear);
  let du = 0, u3 = 0, m36c = 0, m36p = 0, m69c = 0, m69p = 0, o9c = 0, o9p = 0;
  let oldest = null, maxM = 0;
  for (const lot of lots || []) {
    const dt = parseDateVN(lot[0]);
    const rem = Number(lot[1]) || 0;
    if (rem <= 0.01) continue;
    du += rem;
    if (dt && (!oldest || dt < oldest)) oldest = dt;
    const mo = dt ? tinhSoThang(dt, ref) : 0;
    if (mo > maxM) maxM = mo;
    if (mo < 3) u3 += rem;
    else if (mo < 6) { if (isCur) m36c += rem; else m36p += rem; }
    else if (mo < 9) { if (isCur) m69c += rem; else m69p += rem; }
    else { if (isCur) o9c += rem; else o9p += rem; }
  }
  return {
    ngayBD: oldest ? fmtDateVN(oldest) : '',
    du: Math.round(du),
    u3: Math.round(u3),
    m36c: Math.round(m36c),
    m36p: Math.round(m36p),
    m69c: Math.round(m69c),
    m69p: Math.round(m69p),
    o9c: Math.round(o9c),
    o9p: Math.round(o9p),
    months: maxM,
  };
}

export function layTenSheet(rawText) {
  let txt = String(rawText || '').trim();
  const lower = txt.toLowerCase();
  if (lower.includes('điều chỉnh') || lower.includes('dieu chinh')) return 'DC';
  const pOpen = txt.indexOf('('), pClose = txt.indexOf(')');
  if (pOpen >= 0 && pClose > pOpen) {
    txt = txt.slice(pOpen + 1, pClose);
    if (txt.includes('/')) txt = txt.split('/')[0];
  } else if (txt.includes(' - ')) {
    txt = txt.split(' - ')[0];
  }
  return (txt.replace(/[\\/?*\[\]:]/g, '_').trim() || 'CHUA_RO').slice(0, 31);
}

export function detectUnit(matrix, filename = '') {
  const fn = String(filename || '').toLowerCase();
  const mNvFn = fn.match(/(?:^|[^a-z0-9])nv\s*([134])(?:[^0-9]|$)/i);
  if (mNvFn) return `nv${mNvFn[1]}`;
  const mGdFn = fn.match(/(?:^|[^a-z0-9])(?:pgd\s*(?:s[ốo]\s*)?|gd)([1-8])(?:[^0-9]|$)/i);
  if (mGdFn) return `gd${mGdFn[1]}`;
  const b3 = matrix[2]?.[1]?.v ? String(matrix[2][1].v).toLowerCase() : '';
  const mPgd = b3.match(/pgd\s*(?:s[ốo]\s*)?([1-8])|gd([1-8])/i);
  if (mPgd) return `gd${mPgd[1] || mPgd[2]}`;
  const mNv = b3.match(/\bnv\s*([134])\b/i);
  if (mNv) return `nv${mNv[1]}`;
  return 'nv1';
}

function formatMoneyRows(rows, moneyCols) {
  return rows.map((r, ri) =>
    r.map((val, ci) => (ri >= 1 && moneyCols.includes(ci) && String(val ?? '').trim() !== '' ? parseNum(val) : (val ?? '')))
  );
}

export function aggregateGdnVouchers(vouchers) {
  const grp = new Map();
  for (const r of vouchers || []) {
    const k = `${r.u}|${r.c}|${r.cap}|${r.t}|${r.y}`;
    if (!grp.has(k)) grp.set(k, { u: r.u, c: r.c, n: r.n, cap: r.cap, t: r.t, y: r.y, cnt: 0, a: 0, aVnd: 0 });
    const g = grp.get(k);
    g.cnt += 1;
    const vnd = Number.isFinite(Number(r.amtVnd)) ? Math.round(Number(r.amtVnd)) : Math.round((Number(r.a) || 0) * 1e6);
    g.aVnd = Math.round(g.aVnd + vnd);
    g.a = Number((g.aVnd / 1e6).toFixed(6));
  }
  return Array.from(grp.values());
}

export function processGDNFiles(files) {
  const delCols = [30, 26, 22, 15, 13, 11, 6, 2, 0];
  let masterHeader = null;
  const allBody = [];
  const rows5354 = [];
  const gdnVouchers = [];

  for (const file of files) {
    const wb = readXlsxWorkbook(file.buffer);
    const matrix = wb.sheets[wb.sheetNames[0]] || [];
    const unit = detectUnit(matrix, file.originalname);
    let aoa = matrix.map((r) => r.map((c) => c.v));
    aoa.forEach((r) => {
      if (r[25] !== undefined) r[25] = String(r[25]).replace(/\./g, '');
      if (r[27] !== undefined) r[27] = String(r[27]).replace(/\./g, '');
    });
    aoa = aoa.map((r) => {
      const c = [...r];
      for (const idx of delCols) if (idx < c.length) c.splice(idx, 1);
      return c;
    });
    if (aoa.length > 11) aoa.splice(11, 1);
    aoa.splice(0, Math.min(10, aoa.length));
    if (!aoa.length) continue;
    const header = [...aoa[0], 'Đơn vị'];
    if (!masterHeader) masterHeader = header;
    let colNguon = 13, colMaHoSo = 1, colSoCT = 2, colNgayCT = 4, colNgayHT = 5;
    header.forEach((h, idx) => {
      const hl = normKey(h);
      if (hl.includes('nguon nsnn')) colNguon = idx;
      else if (hl.includes('ma ho so')) colMaHoSo = idx;
      else if (hl.includes('so chung tu') || hl.includes('so giay de nghi') || hl.includes('so gdn') || hl.includes('so dntt')) colSoCT = idx;
      else if (hl.includes('ngay chung tu') || hl.includes('ngay de nghi') || hl.includes('ngay lap')) colNgayCT = idx;
      else if (hl.includes('ngay hach toan') || hl.includes('ngay phe duyet') || hl.includes('ngay thanh toan')) colNgayHT = idx;
    });
    for (const r of aoa.slice(1)) {
      const a = String(r[0] || '').trim();
      if (!a || a.toLowerCase().includes('ngày hạch toán') || a.toLowerCase().includes('ngay hach toan')) continue;
      const padded = [...r];
      while (padded.length < 22) padded.push('');
      const rowWithUnit = [...padded.slice(0, 22), UNIT_LABELS[unit] || unit];
      allBody.push(rowWithUnit);
      const ng = cleanText(padded[colNguon]).replace(/^0+/, '') || '0';
      if (ng === '53' || ng === '54') {
        rows5354.push(rowWithUnit);
        const dtCT = parseDateVN(padded[colNgayCT]);
        const dtHT = parseDateVN(padded[colNgayHT]);
        const amtVnd = Math.round(parseNum(padded[19]));
        gdnVouchers.push({
          sheet: 'GDN',
          u: unit,
          maHoSo: cleanText(padded[colMaHoSo]),
          soCT: cleanText(padded[colSoCT]),
          ngayCT: dtCT ? fmtDateISO(dtCT) : '',
          ngayHT: dtHT ? fmtDateISO(dtHT) : '',
          c: cleanText(padded[6]),
          n: cleanText(padded[7]),
          cap: cleanText(padded[9]),
          t: ng,
          y: cleanText(padded[16]),
          amtVnd,
          a: Number((amtVnd / 1e6).toFixed(6)),
        });
      }
    }
  }

  const hdr = masterHeader || ['STT'];
  const xlsxBuf = writeXlsxWorkbook([
    { name: 'GDN_ALL', rows: formatMoneyRows([hdr, ...allBody], [18, 19]), moneyCols: [18, 19] },
    { name: 'NGUON_53_54', rows: formatMoneyRows([hdr, ...rows5354], [18, 19]), moneyCols: [18, 19] },
  ]);

  return {
    totalRows: allBody.length,
    rows5354Count: rows5354.length,
    f53Summary: aggregateGdnVouchers(gdnVouchers),
    gdnVouchers,
    xlsxBase64: xlsxBuf.toString('base64'),
    filename: 'BCVDT_GDN_Nguon53_54.xlsx',
  };
}

export function processDTKBFiles(files) {
  const delCols = [25, 22, 16, 14, 13, 10, 5, 2, 0];
  const created = {};
  const allDataGoc = [];
  let finalHeader = null;
  const parsedRecords = { C301: [], C302: [], C205a: [], DC: [] };
  const advanceVouchers = [];

  for (const file of files) {
    const wb = readXlsxWorkbook(file.buffer);
    const matrix = (wb.sheets[wb.sheetNames[0]] || []).map((r) => r.map((c) => ({ ...c })));
    const unit = detectUnit(matrix, file.originalname);

    for (const row of matrix) {
      if (row[23] && row[23].v !== '') row[23].v = String(row[23].v).replace(/\./g, '');
      for (const ci of delCols) if (ci < row.length) row.splice(ci, 1);
    }
    if (matrix.length > 9) matrix.splice(9, 1);
    matrix.splice(0, Math.min(8, matrix.length));
    if (!matrix.length) continue;

    const splitRow = (r, isHdr = false) => {
      const left = r.slice(0, 9).map((c) => (c ? c.v : ''));
      const mid = String(r[9]?.v ?? '').split('.');
      while (mid.length < 12) mid.push('');
      if (isHdr) mid[0] = '';
      const out = [...left, ...mid.slice(0, 12), ...r.slice(10).map((c) => (c ? c.v : ''))];
      while (out.length < 28) out.push('');
      return [...out.slice(0, 28), isHdr ? 'Đơn vị' : UNIT_LABELS[unit] || unit];
    };

    const hdr = splitRow(matrix[0], true);
    if (!finalHeader) finalHeader = hdr;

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
        if (!created[curName]) created[curName] = [finalHeader];
        continue;
      }
      const sh = curName || 'DC';
      if (!created[sh]) created[sh] = [finalHeader];
      const outRow = splitRow(row, false);
      created[sh].push(outRow);
      allDataGoc.push(outRow);

      const segs = [];
      for (let sIdx = 10; sIdx < 20; sIdx++) {
        let sv = cleanText(outRow[sIdx]);
        if (sIdx === 12 || sIdx === 17 || sIdx === 19) sv = sv.replace(/^0+/, '') || '0';
        segs.push(sv);
      }
      const amtVnd = Math.round(parseNum(outRow[26]));
      const dtCT = parseDateVN(outRow[4]);
      const dtHT = parseDateVN(outRow[5]);
      const ngayCT = dtCT ? fmtDateISO(dtCT) : '';
      const ngayHT = dtHT ? fmtDateISO(dtHT) : '';
      const maHoSo = cleanText(outRow[1]);
      const soCT = cleanText(outRow[2]);
      const maDA = cleanText(outRow[6]);
      const tenDA = cleanText(outRow[7]);
      const hmTm = cleanText(outRow[8]);
      const namKHV = cleanText(outRow[23]);
      const loai = cleanText(outRow[24]);

      if (!parsedRecords[sh]) parsedRecords[sh] = [];
      parsedRecords[sh].push({
        sheet: sh, u: unit, maHoSo, soCT, ngayCT, ngayHT,
        c: maDA, n: tenDA, hmTm, s: segs, y: namKHV, loai, amtVnd,
      });
      if (['C301', 'C302', 'C205a', 'DC'].includes(sh)) {
        advanceVouchers.push({
          sheet: sh,
          u: unit,
          maHoSo,
          soCT,
          ngayCT,
          ngayHT,
          maDA,
          tenDA,
          hmTm,
          tk: cleanText(outRow[10]),
          maNDKT: cleanText(outRow[11]),
          nguon: cleanText(outRow[19]).replace(/^0+/, '') || '0',
          namKHV,
          loai,
          amtVnd,
        });
      }
    }
  }

  const sheetNames = Object.keys(created);
  const xlsxBuf = writeXlsxWorkbook([
    ...sheetNames.map((nm) => ({ name: nm, rows: formatMoneyRows(created[nm], [26]), moneyCols: [26] })),
    { name: 'DATA_GOC', rows: formatMoneyRows([finalHeader || ['STT'], ...allDataGoc], [26]), moneyCols: [26] },
  ]);

  const dtkbVouchers = [
    ...(parsedRecords.C301 || []),
    ...(parsedRecords.C302 || []),
    ...(parsedRecords.C205a || []),
    ...(parsedRecords.DC || []),
  ];
  const { c301Summary: c301Agg, c302Summary: c302Agg, c205aRows: c205aAgg, dcRows: dcAgg, byUnitStats } = aggregateDtkbVouchers(dtkbVouchers);
  const budgetLevelStats = {};
  for (const r of c301Agg) {
    const lvl = (r.s?.[2] || '0').trim() || '0';
    if (!budgetLevelStats[lvl]) budgetLevelStats[lvl] = { count: 0, amountMillion: 0 };
    budgetLevelStats[lvl].count += r.cnt || 1;
    budgetLevelStats[lvl].amountMillion = Number((budgetLevelStats[lvl].amountMillion + (Number(r.a) || 0)).toFixed(4));
  }
  const totalAmountMillion = Number(c301Agg.reduce((a, x) => a + x.a, 0).toFixed(6));

  return {
    sheetStats: Object.fromEntries(sheetNames.map((n) => [n, created[n].length - 1])),
    totalRows: allDataGoc.length,
    c301Count: c301Agg.length,
    c302Count: (parsedRecords.C302 || []).length,
    c205aCount: c205aAgg.length,
    dcCount: (parsedRecords.DC || []).length,
    totalAmountMillion,
    byUnitStats,
    budgetLevelStats,
    c301Summary: c301Agg,
    c302Summary: c302Agg,
    c205aRows: c205aAgg,
    dcRows: dcAgg,
    dtkbVouchers,
    advanceVouchers,
    xlsxBase64: xlsxBuf.toString('base64'),
    filename: 'BCVDT_ChungTu_DTKB_v21.xlsx',
  };
}

export function isDcDisbursementLoai(loai) {
  const s = normKey(loai);
  if (!s) return true; // Legacy/synthetic DC rows without loai column
  if (s.includes('thu hoi') || s.includes('hoan ung') || s.includes('nop tra')) return false;
  return s.includes('tam ung') || s.includes('thanh toan');
}

export function aggregateDtkbVouchers(vouchers) {
  const bySheet = { C301: [], C302: [], C205a: [], DC: [] };
  for (const r of vouchers || []) {
    const sh = bySheet[r.sheet] ? r.sheet : 'C301';
    bySheet[sh].push(r);
  }
  const agg = (arr, includeLoai = false) => {
    const map = new Map();
    for (const r of arr || []) {
      const segs = Array.isArray(r.s) ? r.s : [];
      const k = `${r.u}|${r.c}|${segs.join('.')}|${r.y}`;
      if (!map.has(k)) {
        map.set(k, { u: r.u, c: r.c, n: r.n, s: segs, y: r.y, cnt: 0, a: 0, aVnd: 0, ...(includeLoai ? { _loaiSet: new Set() } : {}) });
      }
      const g = map.get(k);
      g.cnt += 1;
      g.aVnd = Math.round(g.aVnd + (Number(r.amtVnd) || 0));
      g.a = Number((g.aVnd / 1e6).toFixed(6));
      if (includeLoai && r.loai) g._loaiSet.add(cleanText(r.loai));
    }
    return Array.from(map.values()).map((g) => {
      if (!includeLoai) return g;
      const { _loaiSet, ...rest } = g;
      const loaiStr = _loaiSet && _loaiSet.size ? Array.from(_loaiSet).join(', ') : '';
      return loaiStr ? { ...rest, loai: loaiStr } : rest;
    });
  };
  const dcDisbRows = bySheet.DC.filter((r) => isDcDisbursementLoai(r.loai));
  const dcExcludedCount = bySheet.DC.length - dcDisbRows.length;
  const byUnitStats = {};
  for (const r of bySheet.C301) {
    if (!byUnitStats[r.u]) byUnitStats[r.u] = { c301Count: 0, amountMillion: 0 };
    byUnitStats[r.u].c301Count += 1;
    byUnitStats[r.u].amountMillion = Number((byUnitStats[r.u].amountMillion + (Number(r.amtVnd) || 0) / 1e6).toFixed(6));
  }
  return {
    c301Summary: agg(bySheet.C301),
    c302Summary: agg(bySheet.C302),
    c205aRows: agg(bySheet.C205a),
    dcRows: agg(dcDisbRows, true),
    dcExcludedCount,
    byUnitStats,
  };
}

function buildVoucherBaseKey(v) {
  const segPart = Array.isArray(v.s) ? v.s.join('.') : `${v.cap || ''}.${v.t || ''}`;
  return [
    String(v.u || 'nv1').trim(),
    String(v.sheet || 'C301').trim(),
    String(v.soCT || '').trim(),
    String(v.maHoSo || '').trim(),
    String(v.c || v.maDA || '').trim(),
    String(v.hmTm || '').trim(),
    segPart,
    String(v.y || v.namKHV || '').trim(),
    String(Math.round(Number(v.amtVnd) || 0)),
  ].join('|');
}

export function assignVoucherKeys(rows) {
  const seen = new Map();
  return (rows || []).map((r) => {
    const base = buildVoucherBaseKey(r);
    const seq = seen.get(base) || 0;
    seen.set(base, seq + 1);
    return { ...r, vKey: `${base}#${seq}` };
  });
}

export function computeVoucherWatermarks(rows) {
  const wm = {};
  for (const r of rows || []) {
    const u = r.u || 'nv1';
    if (!wm[u]) wm[u] = { maxNgayCT: '', maxNgayHT: '', minNgayCT: '', minNgayHT: '', count: 0 };
    const slot = wm[u];
    slot.count += 1;
    if (r.ngayCT) {
      if (!slot.maxNgayCT || r.ngayCT > slot.maxNgayCT) slot.maxNgayCT = r.ngayCT;
      if (!slot.minNgayCT || r.ngayCT < slot.minNgayCT) slot.minNgayCT = r.ngayCT;
    }
    if (r.ngayHT) {
      if (!slot.maxNgayHT || r.ngayHT > slot.maxNgayHT) slot.maxNgayHT = r.ngayHT;
      if (!slot.minNgayHT || r.ngayHT < slot.minNgayHT) slot.minNgayHT = r.ngayHT;
    }
  }
  return wm;
}

function daysBetweenIso(d1, d2) {
  if (!d1 || !d2) return null;
  const t1 = Date.parse(`${d1}T00:00:00Z`);
  const t2 = Date.parse(`${d2}T00:00:00Z`);
  if (!Number.isFinite(t1) || !Number.isFinite(t2)) return null;
  return Math.round((t2 - t1) / 86400000);
}

/**
 * Compare incoming DTKB (9.6) or GDN (9.5 - 53/54) vouchers against existing voucher ledger.
 * Policy (confirmed with user):
 * - New if ngayCT > maxNgayCT OR ngayHT > maxNgayHT (or unit has no prior ledger).
 * - Past additions (both ngayCT <= maxNgayCT and ngayHT <= maxNgayHT) are NOT auto-merged; surfaced with suggestions.
 * - Missing old rows are only flagged when incoming file looks cumulative (minDate near existing minDate).
 */
export function diffVoucherLedger(existingRows = [], incomingRows = [], prevWatermarks = null, opts = {}) {
  const existingKeyed = assignVoucherKeys(existingRows);
  const incomingKeyed = assignVoucherKeys(incomingRows);
  const existingWm = prevWatermarks && Object.keys(prevWatermarks).length ? prevWatermarks : computeVoucherWatermarks(existingKeyed);
  const incomingWm = computeVoucherWatermarks(incomingKeyed);

  const uploadedUnits = Array.from(new Set(incomingKeyed.map((r) => r.u || 'nv1')));
  const existingByUnit = new Map();
  for (const r of existingKeyed) {
    const u = r.u || 'nv1';
    if (!existingByUnit.has(u)) existingByUnit.set(u, []);
    existingByUnit.get(u).push(r);
  }
  const incomingByUnit = new Map();
  for (const r of incomingKeyed) {
    const u = r.u || 'nv1';
    if (!incomingByUnit.has(u)) incomingByUnit.set(u, []);
    incomingByUnit.get(u).push(r);
  }

  const matched = [];
  const newRows = [];
  const pastAdditions = [];
  const missingOld = [];
  const unitMeta = {};

  for (const u of uploadedUnits) {
    const exList = existingByUnit.get(u) || [];
    const inList = incomingByUnit.get(u) || [];
    const wm = existingWm[u] || { maxNgayCT: '', maxNgayHT: '', minNgayCT: '', minNgayHT: '', count: 0 };
    const inW = incomingWm[u] || { maxNgayCT: '', maxNgayHT: '', minNgayCT: '', minNgayHT: '', count: 0 };
    const isInitialBaseline = exList.length === 0;

    // Detect whether uploaded file is cumulative (from start of period) vs incremental (new period only)
    const exMin = wm.minNgayCT || wm.minNgayHT || '';
    const inMin = inW.minNgayCT || inW.minNgayHT || '';
    const minGapDays = daysBetweenIso(exMin, inMin);
    const isCumulative = !isInitialBaseline && (minGapDays === null || minGapDays <= 7);

    const exKeySet = new Set(exList.map((r) => r.vKey));
    const inKeySet = new Set(inList.map((r) => r.vKey));
    const exDocMap = new Map();
    for (const r of exList) {
      if (!r.soCT) continue;
      const dk = `${r.u}|${r.sheet}|${r.soCT}|${r.c || ''}`;
      if (!exDocMap.has(dk)) exDocMap.set(dk, []);
      exDocMap.get(dk).push(r);
    }

    let uMatched = 0, uNew = 0, uPast = 0, uMissing = 0;

    for (const r of inList) {
      if (exKeySet.has(r.vKey)) {
        matched.push(r);
        uMatched++;
        continue;
      }
      if (isInitialBaseline) {
        newRows.push(r);
        uNew++;
        continue;
      }
      const isNewByCT = Boolean(r.ngayCT && (!wm.maxNgayCT || r.ngayCT > wm.maxNgayCT));
      const isNewByHT = Boolean(r.ngayHT && (!wm.maxNgayHT || r.ngayHT > wm.maxNgayHT));
      if (isNewByCT || isNewByHT) {
        newRows.push(r);
        uNew++;
      } else {
        // Past-date addition: classify suggestion
        const dk = r.soCT ? `${r.u}|${r.sheet}|${r.soCT}|${r.c || ''}` : '';
        const siblings = dk ? (exDocMap.get(dk) || []) : [];
        let reasonCode = 'PAST_OTHER';
        let suggestion = 'Chứng từ ngày quá khứ mới xuất hiện — cần rà soát kỹ trước khi bổ sung';
        let recommended = false;
        if (siblings.length) {
          reasonCode = 'MODIFIED_EXISTING';
          suggestion = `Trùng Số CT "${r.soCT}" đã có nhưng khác số tiền/nguồn/HM-TM — kiểm tra sửa đổi chứng từ`;
          recommended = false;
        } else if (r.sheet === 'DC' || r.sheet === 'C205a' || (r.ngayHT && wm.maxNgayHT && daysBetweenIso(r.ngayHT, wm.maxNgayHT) <= 7)) {
          reasonCode = 'LATE_POST_OR_ADJ';
          suggestion = (r.sheet === 'DC' || r.sheet === 'C205a')
            ? 'Phiếu điều chỉnh / nộp trả quá khứ bổ sung — nên xem xét bổ sung'
            : 'Chứng từ hạch toán bổ sung sát mốc kỳ trước — nên xem xét bổ sung';
          recommended = true;
        }
        pastAdditions.push({ ...r, reasonCode, suggestion, recommended });
        uPast++;
      }
    }

    if (isCumulative) {
      for (const r of exList) {
        if (!inKeySet.has(r.vKey)) {
          missingOld.push({
            ...r,
            suggestion: 'Không còn xuất hiện trên file lũy kế mới (có thể đã hủy / điều chỉnh trên KBNN) — chọn Gỡ bỏ nếu đúng đã hủy',
          });
          uMissing++;
        }
      }
    }

    unitMeta[u] = {
      unit: u,
      isInitialBaseline,
      isCumulative,
      modeLabel: isInitialBaseline ? 'Khởi tạo mốc đầu' : (isCumulative ? 'File lũy kế' : 'File phát sinh kỳ mới'),
      prevMaxNgayCT: wm.maxNgayCT || '',
      prevMaxNgayHT: wm.maxNgayHT || '',
      newMaxNgayCT: inW.maxNgayCT || '',
      newMaxNgayHT: inW.maxNgayHT || '',
      matchedCount: uMatched,
      newCount: uNew,
      pastCount: uPast,
      missingCount: uMissing,
    };
  }

  return {
    uploadedUnits,
    unitMeta,
    matchedCount: matched.length,
    newRows,
    pastAdditions,
    missingOld,
    existingKeyed,
    incomingKeyed,
  };
}

export function applyVoucherLedgerMerge(existingRows = [], diffResult, decisions = {}) {
  const approvePastSet = new Set(Array.isArray(decisions.approvePastKeys) ? decisions.approvePastKeys : []);
  const removeMissingSet = new Set(Array.isArray(decisions.removeMissingKeys) ? decisions.removeMissingKeys : []);
  const existingKeyed = diffResult?.existingKeyed || assignVoucherKeys(existingRows);

  const kept = existingKeyed.filter((r) => !removeMissingSet.has(r.vKey));
  const addedNew = diffResult?.newRows || [];
  const addedPast = (diffResult?.pastAdditions || []).filter((r) => approvePastSet.has(r.vKey));
  const merged = [...kept, ...addedNew, ...addedPast];
  const watermarks = computeVoucherWatermarks(merged);

  return {
    rows: merged,
    watermarks,
    stats: {
      keptCount: kept.length,
      addedNewCount: addedNew.length,
      addedPastCount: addedPast.length,
      removedMissingCount: existingKeyed.length - kept.length,
      totalCount: merged.length,
    },
  };
}

export function processTraCuuAndEnrich(traCuuFiles, dtkbFile = null) {
  const delCols = [26, 25, 24, 21, 20, 11, 8, 5, 1, 0];
  const lookupBySheet = { C301: new Map(), C302: new Map(), C205a: new Map(), DC: new Map() };
  const allLookup = new Map();
  const fileStats = [];

  for (const file of traCuuFiles) {
    const wb = readXlsxWorkbook(file.buffer);
    let aoa = (wb.sheets[wb.sheetNames[0]] || []).map((r) => r.map((c) => c.v));
    aoa.forEach((r) => { if (r[23] !== undefined) r[23] = String(r[23]).replace(/\./g, ''); });
    aoa = aoa.map((r) => { const c = [...r]; for (const ci of delCols) if (ci < c.length) c.splice(ci, 1); return c; });
    if (aoa.length > 9) aoa.splice(9, 1);
    aoa.splice(0, Math.min(8, aoa.length));
    const body = aoa.slice(1).filter((r) => cleanText(r[0]) !== '');
    if (body.length > 0 && body[0].some((x) => cleanText(x) !== '')) body.shift();

    const up = (file.originalname || '').toUpperCase();
    let sName = 'C302';
    if (up.includes('C301')) sName = 'C301';
    else if (up.includes('C205A')) sName = 'C205a';
    else if (up.includes('DC') || up.includes('DIEU CHINH') || up.includes('ĐIỀU CHỈNH')) sName = 'DC';

    let mapped = 0;
    for (const r of body) {
      const keyG = cleanText(r[6]).toLowerCase();
      const valJ = cleanText(r[9]);
      if (keyG && valJ) {
        if (!lookupBySheet[sName].has(keyG)) { lookupBySheet[sName].set(keyG, valJ); mapped++; }
        if (!allLookup.has(keyG)) allLookup.set(keyG, valJ);
      }
    }
    fileStats.push({ name: file.originalname, sheetName: sName, rows: body.length, mapped });
  }

  let enrichedXlsxBase64 = null;
  let emptyIFound = 0, filledI = 0;
  if (dtkbFile) {
    const wb = readXlsxWorkbook(dtkbFile.buffer);
    const outSheets = [];
    for (const sName of wb.sheetNames) {
      const aoa = (wb.sheets[sName] || []).map((r) => r.map((c) => c.v));
      if ((sName === 'C301' || sName === 'C302') && aoa.length > 1) {
        const dict = lookupBySheet[sName]?.size ? lookupBySheet[sName] : allLookup;
        for (let r = 1; r < aoa.length; r++) {
          const row = aoa[r];
          while (row.length <= 8) row.push('');
          if (cleanText(row[8]) === '') {
            emptyIFound++;
            const keyC = cleanText(row[2]).toLowerCase();
            if (keyC && dict.has(keyC)) { row[8] = dict.get(keyC); filledI++; }
          }
        }
      }
      outSheets.push({ name: sName, rows: formatMoneyRows(aoa, [26]), moneyCols: [26] });
    }
    enrichedXlsxBase64 = writeXlsxWorkbook(outSheets).toString('base64');
  }

  return {
    fileStats,
    dictSizes: { C301: lookupBySheet.C301.size, C302: lookupBySheet.C302.size, all: allLookup.size },
    emptyIFound,
    filledI,
    xlsxBase64: enrichedXlsxBase64,
    filename: 'BCVDT_DTKB_BoSungCotI.xlsx',
  };
}

function makeEmptyTabmisVnd() {
  return { a1813: 0, a1713: 0, a8211: 0, a1466: 0, a1416: 0, a1417: 0, a8956: 0, a8957: 0, ckc: 0, khv: 0, otherTk: 0, newAdvDom: 0, totalDom: 0, newAdvOda: 0, totalOda: 0, totalTt: 0 };
}

function finalizeTabmisVnd(v) {
  v.a1813 = Math.round(v.a1813);
  v.a1713 = Math.round(v.a1713);
  v.a8211 = Math.round(v.a8211);
  v.a1466 = Math.round(v.a1466);
  v.a1416 = Math.round(v.a1416);
  v.a1417 = Math.round(v.a1417 || 0);
  v.a8956 = Math.round(v.a8956);
  v.a8957 = Math.round(v.a8957 || 0);
  v.ckc = Math.round(v.ckc);
  v.khv = Math.round(v.khv);
  v.otherTk = Math.round(v.otherTk);
  v.newAdvDom = v.a1713 - Math.abs(v.a1813);
  v.totalDom = v.a8211 + v.newAdvDom;
  v.newAdvOda = (v.a1416 + v.a1417) - Math.abs(v.a1466);
  v.totalOda = (v.a8956 + v.a8957) + v.newAdvOda;
  v.totalTt = v.totalDom + v.totalOda + v.otherTk;
  return v;
}

function addTkVnd(vndObj, tk, thucTeVnd, ckcVnd, dtoanVnd) {
  vndObj.khv += dtoanVnd;
  vndObj.ckc += ckcVnd;
  if (tk === '1813') vndObj.a1813 += thucTeVnd;
  else if (tk === '1713') vndObj.a1713 += thucTeVnd;
  else if (tk === '8211') vndObj.a8211 += thucTeVnd;
  else if (tk === '1466') vndObj.a1466 += thucTeVnd;
  else if (tk === '1416') vndObj.a1416 += thucTeVnd;
  else if (tk === '1417') vndObj.a1417 = (vndObj.a1417 || 0) + thucTeVnd;
  else if (tk === '8956') vndObj.a8956 += thucTeVnd;
  else if (tk === '8957') vndObj.a8957 = (vndObj.a8957 || 0) + thucTeVnd;
  else vndObj.otherTk += thucTeVnd;
}

const TABMIS_ACCT_RE = /^\d{2}\.\d{4}(?:\.[0-9A-Za-z]*){9,10}$/;
const TABMIS_NUM_TOK_RE = /^[-(]?\d[\d.,]*\)?$/;

function decodeHtmlEntities(str) {
  return String(str || '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCharCode(parseInt(dec, 10)));
}

function parseTabmisNumToken(tok) {
  const s = String(tok ?? '').trim();
  if (!s) return 0;
  if (/^\([\d.,]+\)$/.test(s)) return -Math.abs(parseNum(s.slice(1, -1)));
  return parseNum(s);
}

/**
 * Parse Tabmis .tsv (tab-separated) or .txt (including HTML/MSHTML-wrapped exports with line-wrapped numbers).
 * Anchors each record on 12-segment account code (allowing empty 12th segment like "...43." or 11-segment legacy).
 * Extracts the 4 immediately following numbers: [D.toán, Cam kết chi, Thực tế, Số dư DT].
 * Preserves ALL budget levels (Cấp NS) without hard-filtering cap=2.
 */
export function parseTabmisTextRecords(rawText, filename = '') {
  const text = String(rawText || '').replace(/^\uFEFF/, '');
  const isHtml = /<(?:html|body|table|tr|td|pre|div|p|br)\b/i.test(text);
  const lowerName = String(filename || '').toLowerCase();

  // Fast path: clean standard .tsv / .csv without HTML tags
  if (!isHtml && (lowerName.endsWith('.tsv') || lowerName.endsWith('.csv'))) {
    const sep = lowerName.endsWith('.csv') ? ',' : '\t';
    const lines = text.split(/\r?\n/).filter((l) => l.trim() !== '');
    const parsed = [];
    for (const line of lines) {
      const cols = line.split(sep).map((c) => c.trim());
      if (TABMIS_ACCT_RE.test(cols[0] || '') && cols.length >= 5) {
        parsed.push([cols[0], cols[1], cols[2], cols[3], cols[4]]);
      }
    }
    if (parsed.length > 0) return parsed;
  }

  // Unified token-stream parser for HTML-wrapped .txt / line-wrapped .txt / irregular .tsv
  let body = text;
  if (isHtml) {
    const bodyMatch = text.match(/<body\b[^>]*>([\s\S]*?)<\/body>/i);
    if (bodyMatch) body = bodyMatch[1];
    body = body.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ');
    body = body.replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ');
    body = body.replace(/<[^>]+>/g, ' ');
    body = decodeHtmlEntities(body);
  }

  const tokens = body.split(/\s+/).filter(Boolean);
  const out = [];
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    if (!TABMIS_ACCT_RE.test(tok)) continue;
    const nums = [];
    let j = i + 1;
    while (j < tokens.length && nums.length < 4) {
      if (TABMIS_ACCT_RE.test(tokens[j])) break;
      if (TABMIS_NUM_TOK_RE.test(tokens[j])) {
        nums.push(tokens[j]);
      }
      j++;
    }
    if (nums.length === 4) {
      out.push([tok, nums[0], nums[1], nums[2], nums[3]]);
      i = j - 1;
    }
  }
  return out;
}

export function processTabmisFiles(files, opts = {}) {
  const kbnnMap = opts.kbnnMap || KBNN_UNIT_MAP;
  const resolveUnit = (kbnn) => kbnnMap[cleanText(kbnn).replace(/^0+/, '')] || 'unknown';
  const byProject = {};
  const byUnitProject = {};
  const byKbnnSummary = {};
  const odaByProject = {};
  const details = [];
  let totalRows = 0, nonZeroRows = 0, totalKhvVnd = 0, totalTtVnd = 0, ckcTotalVnd = 0, balanceMismatchCount = 0;

  for (const file of files) {
    const name = file.originalname.toLowerCase();
    let rows = [];
    if (name.endsWith('.tsv') || name.endsWith('.txt') || name.endsWith('.csv') || name.endsWith('.html') || name.endsWith('.htm')) {
      const text = file.buffer.toString('utf8');
      rows = parseTabmisTextRecords(text, file.originalname);
    } else {
      const wb = readXlsxWorkbook(file.buffer);
      rows = (wb.sheets[wb.sheetNames[0]] || []).slice(1).map((r) => r.map((c) => c.v));
    }
    for (const r of rows) {
      totalRows++;
      const acct = cleanText(r[0]);
      const parts = acct.split('.');
      if (parts.length < 11) continue;
      const quy = parts[0] || '';
      const tk = parts[1];
      const ndkt = parts[2];
      const cap = parts[3].replace(/^0+/, '') || '0';
      const maDA = parts[4];
      const dbhc = parts[5] || '';
      const chuong = parts[6] || '';
      const nganh = parts[7] || '';
      const ctmt = parts[8] || '';
      const kbnn = cleanText(parts[9]).replace(/^0+/, '') || '0';
      const unit = resolveUnit(kbnn);
      const nguon = parts[10].replace(/^0+/, '') || '0';
      const pd12 = parts[11] || '';
      const srcBucket = classifySourceCode(nguon) || 'other';

      const dtoanVnd = Math.round(parseTabmisNumToken(r[1]));
      const ckcVnd = Math.round(parseTabmisNumToken(r[2]));
      const thucTeVnd = Math.round(parseTabmisNumToken(r[3]));
      const soDuVnd = Math.round(parseTabmisNumToken(r[4]));
      const diffCheck = Math.abs((dtoanVnd - ckcVnd - thucTeVnd) - soDuVnd);
      const balanceOk = diffCheck <= 1;
      if (!balanceOk) balanceMismatchCount++;
      if (dtoanVnd === 0 && ckcVnd === 0 && thucTeVnd === 0 && soDuVnd === 0) continue;
      nonZeroRows++;

      const dtoan = dtoanVnd / 1e6;
      const thucTe = thucTeVnd / 1e6;
      totalKhvVnd += dtoanVnd;
      ckcTotalVnd += ckcVnd;

      if (!byKbnnSummary[kbnn]) {
        byKbnnSummary[kbnn] = { kbnn, unit, rowCount: 0, vnd: makeEmptyTabmisVnd() };
      }
      byKbnnSummary[kbnn].rowCount++;
      addTkVnd(byKbnnSummary[kbnn].vnd, tk, thucTeVnd, ckcVnd, dtoanVnd);

      if (!byProject[maDA]) {
        byProject[maDA] = {
          khv: 0, tt: 0, netAdv: 0,
          bySource: {}, byRawSource: {},
          vnd: makeEmptyTabmisVnd(),
          byCap: {},
          units: [],
        };
      }
      const pj = byProject[maDA];
      if (!pj.units.includes(unit)) pj.units.push(unit);
      addTkVnd(pj.vnd, tk, thucTeVnd, ckcVnd, dtoanVnd);
      if (!pj.byCap[cap]) pj.byCap[cap] = makeEmptyTabmisVnd();
      addTkVnd(pj.byCap[cap], tk, thucTeVnd, ckcVnd, dtoanVnd);
      pj.khv = Number((pj.khv + dtoan).toFixed(6));
      const signedTtVnd = (tk === '1813' || tk === '1466') ? -Math.abs(thucTeVnd) : thucTeVnd;
      const signedTt = signedTtVnd / 1e6;
      if (!pj.bySource[srcBucket]) pj.bySource[srcBucket] = { khv: 0, tt: 0, vnd: 0 };
      pj.bySource[srcBucket].khv = Number((pj.bySource[srcBucket].khv + dtoan).toFixed(6));
      pj.bySource[srcBucket].tt = Number((pj.bySource[srcBucket].tt + signedTt).toFixed(6));
      pj.bySource[srcBucket].vnd += signedTtVnd;
      if (!pj.byRawSource[nguon]) pj.byRawSource[nguon] = { khv: 0, tt: 0, vnd: 0 };
      pj.byRawSource[nguon].khv = Number((pj.byRawSource[nguon].khv + dtoan).toFixed(6));
      pj.byRawSource[nguon].tt = Number((pj.byRawSource[nguon].tt + signedTt).toFixed(6));
      pj.byRawSource[nguon].vnd += signedTtVnd;
      if (['1416', '1417', '1466', '1713', '1813'].includes(tk)) {
        pj.netAdv = Number((pj.netAdv + signedTt).toFixed(6));
      }

      const upKey = `${unit}|${maDA}`;
      if (!byUnitProject[upKey]) {
        byUnitProject[upKey] = {
          unit, maDA,
          kbnns: [],
          bySource: {},
          byCap: {},
          vnd: makeEmptyTabmisVnd(),
        };
      }
      const up = byUnitProject[upKey];
      if (!up.kbnns.includes(kbnn)) up.kbnns.push(kbnn);
      addTkVnd(up.vnd, tk, thucTeVnd, ckcVnd, dtoanVnd);
      if (!up.byCap[cap]) up.byCap[cap] = makeEmptyTabmisVnd();
      addTkVnd(up.byCap[cap], tk, thucTeVnd, ckcVnd, dtoanVnd);
      if (!up.bySource[srcBucket]) up.bySource[srcBucket] = { khv: 0, tt: 0, vnd: 0 };
      up.bySource[srcBucket].khv = Number((up.bySource[srcBucket].khv + dtoan).toFixed(6));
      up.bySource[srcBucket].tt = Number((up.bySource[srcBucket].tt + signedTt).toFixed(6));
      up.bySource[srcBucket].vnd += signedTtVnd;

      if (['1466', '1416', '1417', '8956', '8957'].includes(tk) || nguon === '53' || nguon === '54') {
        const oKey = `${unit}|${maDA}|${nguon}`;
        if (!odaByProject[oKey]) {
          odaByProject[oKey] = { unit, maDA, nguon, kbnn, vnd: makeEmptyTabmisVnd() };
        }
        addTkVnd(odaByProject[oKey].vnd, tk, thucTeVnd, ckcVnd, dtoanVnd);
      }

      details.push([
        file.originalname, acct,
        quy, tk, ndkt, cap, maDA, dbhc, chuong, nganh, ctmt, kbnn, nguon, pd12,
        unit, srcBucket,
        dtoanVnd, ckcVnd, thucTeVnd, soDuVnd,
        balanceOk ? 'Khớp' : `Lệch ${diffCheck}`,
      ]);
    }
  }

  for (const pj of Object.values(byProject)) {
    finalizeTabmisVnd(pj.vnd);
    Object.values(pj.byCap).forEach(finalizeTabmisVnd);
    pj.totalDom = Number((pj.vnd.totalDom / 1e6).toFixed(6));
    pj.totalOda = Number((pj.vnd.totalOda / 1e6).toFixed(6));
    pj.tt = Number((pj.vnd.totalTt / 1e6).toFixed(6));
    pj.ckc = Number((pj.vnd.ckc / 1e6).toFixed(6));
    pj.netAdv = Number(((pj.vnd.newAdvDom + pj.vnd.newAdvOda) / 1e6).toFixed(6));
    totalTtVnd += pj.vnd.totalTt;
  }
  for (const up of Object.values(byUnitProject)) {
    finalizeTabmisVnd(up.vnd);
    Object.values(up.byCap).forEach(finalizeTabmisVnd);
    up.khv = Number((up.vnd.khv / 1e6).toFixed(6));
    up.tt = Number((up.vnd.totalTt / 1e6).toFixed(6));
    up.ckc = Number((up.vnd.ckc / 1e6).toFixed(6));
  }
  for (const kb of Object.values(byKbnnSummary)) {
    finalizeTabmisVnd(kb.vnd);
  }
  for (const od of Object.values(odaByProject)) {
    finalizeTabmisVnd(od.vnd);
  }

  const hdr = [
    'File nguồn', 'Tài khoản (12 PĐ)',
    'PĐ1: Quỹ', 'PĐ2: TK', 'PĐ3: NDKT', 'PĐ4: Cấp NS', 'PĐ5: Mã DA', 'PĐ6: ĐBHC',
    'PĐ7: Chương', 'PĐ8: Ngành', 'PĐ9: CTMT', 'PĐ10: KBNN', 'PĐ11: Nguồn', 'PĐ12: Dự phòng',
    'Đơn vị', 'Nhóm nguồn',
    'Dự toán (Đồng)', 'Cam kết chi (Đồng)', 'Thực tế (Đồng)', 'Số dư DT (Đồng)', 'Đối soát DT',
  ];
  const xlsxBuf = writeXlsxWorkbook([{
    name: 'Tabmis_Clean',
    rows: [hdr, ...details],
    moneyCols: [16, 17, 18, 19],
    intMoney: true,
    headerRows: [0],
    freezeRow: 1,
    landscape: true,
  }]);
  return {
    totalRows,
    nonZeroRows,
    balanceMismatchCount,
    projectCount: Object.keys(byProject).length,
    totalKhvMillion: Number((totalKhvVnd / 1e6).toFixed(4)),
    totalTtMillion: Number((totalTtVnd / 1e6).toFixed(4)),
    totalKhvVnd,
    totalTtVnd,
    ckcTotalVnd,
    ckcTotalMillion: Number((ckcTotalVnd / 1e6).toFixed(4)),
    byProject,
    byUnitProject,
    byKbnnSummary,
    odaByProject,
    xlsxBase64: xlsxBuf.toString('base64'),
    filename: 'BCVDT_Tabmis_DaXuLy.xlsx',
  };
}

export function processTHBCFile(file) {
  let aoa = [];
  if (file.originalname.toLowerCase().endsWith('.csv')) {
    aoa = file.buffer.toString('utf8').replace(/^\uFEFF/, '').split(/\r?\n/).filter((l) => l.trim()).map((l) => l.split(','));
  } else {
    const wb = readXlsxWorkbook(file.buffer);
    aoa = (wb.sheets[wb.sheetNames[0]] || []).map((r) => r.map((c) => c.v));
  }
  const hdr = (aoa[0] || []).map((h) => normKey(h));
  const cIdx = hdr.findIndex((k) => k.includes('ma du an') || k.includes('ma da') || k === 'ma');
  const kIdx = hdr.findIndex((k) => k.includes('khv') || k.includes('ke hoach'));
  const tIdx = hdr.findIndex((k) => k.includes('giai ngan') || k.includes('thanh toan') || k.includes('so tien'));
  const sIdx = hdr.findIndex((k) => k.includes('nguon von') || k === 'nguon' || k.includes('ma nguon'));
  const byProject = {};
  let totalKhv = 0, totalTt = 0;
  for (const r of aoa.slice(1)) {
    const code = cIdx >= 0 ? cleanText(r[cIdx]) : '';
    if (!code) continue;
    const khv = kIdx >= 0 ? parseNum(r[kIdx]) : 0;
    const tt = tIdx >= 0 ? parseNum(r[tIdx]) : 0;
    if (!byProject[code]) byProject[code] = { khv: 0, tt: 0, bySource: {} };
    byProject[code].khv = Number((byProject[code].khv + khv).toFixed(6));
    byProject[code].tt = Number((byProject[code].tt + tt).toFixed(6));
    totalKhv += khv;
    totalTt += tt;
    if (sIdx >= 0) {
      const rawSrc = cleanText(r[sIdx]);
      const bucket = classifySourceCode(rawSrc) || (normKey(rawSrc).includes('dat') ? 'dat' : (rawSrc ? 'other' : ''));
      if (bucket) {
        if (!byProject[code].bySource[bucket]) byProject[code].bySource[bucket] = { khv: 0, tt: 0 };
        byProject[code].bySource[bucket].khv = Number((byProject[code].bySource[bucket].khv + khv).toFixed(6));
        byProject[code].bySource[bucket].tt = Number((byProject[code].bySource[bucket].tt + tt).toFixed(6));
      }
    }
  }
  return {
    rowCount: Math.max(0, aoa.length - 1),
    projectCount: Object.keys(byProject).length,
    totalKhvMillion: Number(totalKhv.toFixed(4)),
    totalTtMillion: Number(totalTt.toFixed(4)),
    hasSourceCol: sIdx >= 0,
    byProject,
  };
}

export function processAdvancesWorkbook(file, refDateStr = '2026-12-24', fiscalYear = 2026, codeToInvestor = {}) {
  const wb = readXlsxWorkbook(file.buffer);
  const refDate = parseDateVN(refDateStr) || new Date(fiscalYear, 11, 24);
  const findSheetWithHeader = (names) => {
    const found = wb.sheetNames.find((s) => names.includes(s.trim().toLowerCase()));
    if (!found) return { header: [], rows: [] };
    const all = (wb.sheets[found] || []).map((r) => r.map((c) => c.v));
    return { header: all[0] || [], rows: all.slice(1) };
  };
  const tuSheet = findSheetWithHeader(['tu', 'c301']);
  const huSheet = findSheetWithHeader(['hu', 'c302']);
  const ntSheet = findSheetWithHeader(['nt', 'c205a']);

  const detectMoneyCol = (hdr) => {
    const idx = hdr.findIndex((h) => normKey(h).includes('so tien'));
    return idx >= 0 ? idx : 26;
  };
  const tuMoneyCol = detectMoneyCol(tuSheet.header);
  const huMoneyCol = detectMoneyCol(huSheet.header);
  const ntMoneyCol = detectMoneyCol(ntSheet.header);

  const readAmt = (r, idx) => {
    let v = parseNum(r[idx]);
    if (!v && idx === 26 && String(r[25] ?? '').trim() !== '') v = parseNum(r[25]);
    return v;
  };

  const groups = new Map();
  const makeKey = (r) =>
    [cleanText(r[6]), cleanText(r[8]), cleanText(r[23]), cleanText(r[11]), cleanText(r[19]).replace(/^0+/, '') || '0']
      .map((x) => x.toLowerCase())
      .join('||');

  for (const r of tuSheet.rows) {
    const amt = readAmt(r, tuMoneyCol);
    const loai = cleanText(r[24]).toLowerCase();
    if (amt <= 0) continue;
    if (loai && !loai.includes('tạm ứng') && !loai.includes('tam ung')) continue;
    const k = makeKey(r);
    if (!groups.has(k)) {
      const maDA = cleanText(r[6]);
      groups.set(k, {
        unit: 'nv1',
        maDA,
        tenDA: cleanText(r[7]),
        hmTm: cleanText(r[8]),
        namKHV: cleanText(r[23]),
        maNDKT: cleanText(r[11]),
        nguon: cleanText(r[19]).replace(/^0+/, '') || '0',
        investor: codeToInvestor[maDA] || 'Chưa xác định CĐT',
        items: [],
        cleared: 0,
      });
    }
    groups.get(k).items.push({ date: parseDateVN(r[4]) || refDate, amt });
  }
  for (const [rows, col] of [[huSheet.rows, huMoneyCol], [ntSheet.rows, ntMoneyCol]]) {
    for (const r of rows) {
      const amt = Math.abs(readAmt(r, col));
      if (amt <= 0) continue;
      const k = makeKey(r);
      if (groups.has(k)) groups.get(k).cleared += amt;
    }
  }

  const out = [];
  for (const g of groups.values()) {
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
        out.push({
          unit: g.unit,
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
  out.sort((a, b) => b.du - a.du);
  const totalDuVnd = out.reduce((a, x) => a + x.du, 0);
  const totalO9Vnd = out.reduce((a, x) => a + x.o9c + x.o9p, 0);
  return {
    count: out.length,
    totalDuVnd,
    totalO9Vnd,
    refDate: fmtDateISO(refDate),
    advanceSummary: out,
  };
}

export function buildAdvanceDedupKey({ soCT = '', maDA = '', hmTm = '', maNDKT = '', nguon = '', amt = 0 }) {
  return [
    cleanText(soCT).toLowerCase(),
    cleanText(maDA).toLowerCase(),
    cleanText(hmTm).toLowerCase(),
    cleanText(maNDKT).toLowerCase(),
    (cleanText(nguon).replace(/^0+/, '') || '0').toLowerCase(),
    String(Math.round(Number(amt) || 0)),
  ].join('|');
}

export function classifyTabmisVariance(dtkbVnd, tabmisVnd, ckcVnd = 0, savedCategory = '') {
  const d = Math.round(Number(dtkbVnd) || 0);
  const t = Math.round(Number(tabmisVnd) || 0);
  const c = Math.round(Number(ckcVnd) || 0);
  const diffVnd = d - t;
  const absDiff = Math.abs(diffVnd);
  if (absDiff === 0) {
    return { diffVnd: 0, status: 'EXACT', label: 'Khớp 0 đ', suggestedCategory: '' };
  }
  if (absDiff <= 1000) {
    return { diffVnd, status: 'ROUNDING', label: 'Lệch nhỏ (≤ 1.000 đ)', suggestedCategory: savedCategory || '' };
  }
  const cat = ['A', 'B', 'C', 'D'].includes(String(savedCategory || '').toUpperCase())
    ? String(savedCategory).toUpperCase()
    : '';
  let suggestedCategory = cat;
  if (!suggestedCategory && c > 0 && Math.abs(absDiff - c) <= 1000) suggestedCategory = 'A';
  if (cat) {
    return { diffVnd, status: 'EXPLAINED', label: `Đã giải trình (${cat})`, suggestedCategory };
  }
  return {
    diffVnd,
    status: 'UNEXPLAINED',
    label: suggestedCategory === 'A' ? 'Gợi ý A (CKC)' : 'Chưa giải trình',
    suggestedCategory: suggestedCategory || 'E',
  };
}

function extractMaDaFromHm(hmTm, fallback = '') {
  const m = String(hmTm || '').match(/^HM_(\d+)_/i);
  if (m) return m[1];
  return cleanText(fallback);
}

function computeGroupDuVnd(group) {
  return Math.round((group.lots || []).reduce((s, l) => s + (Number(l.amt) || 0), 0));
}

function isAdvanceC205a(v) {
  const loai = normKey(v.loai || '');
  const tk = cleanText(v.tk || '');
  return loai.includes('tam ung') || tk === '1713' || tk === '1416' || tk === '1417';
}

function isAdvanceDC(v) {
  const loai = normKey(v.loai || '');
  return loai.includes('tam ung') || loai.includes('thu hoi khv ung') || loai.includes('thu hoi tam ung');
}

function findHmSuggestions(groups, maDA, maNDKT) {
  const sameProj = [];
  for (const g of groups || []) {
    if (String(g.maDA || '') !== String(maDA || '')) continue;
    sameProj.push({
      hmTm: g.hmTm,
      maNDKT: g.maNDKT,
      tenDA: g.tenDA,
      du: computeGroupDuVnd(g),
      exactNdkt: String(g.maNDKT || '') === String(maNDKT || ''),
    });
  }
  sameProj.sort((a, b) => (Number(b.exactNdkt) - Number(a.exactNdkt)) || (b.du - a.du));
  const seen = new Set();
  const unique = [];
  for (const s of sameProj) {
    const k = `${s.hmTm}||${s.maNDKT}`;
    if (seen.has(k)) continue;
    seen.add(k);
    unique.push(s);
    if (unique.length >= 8) break;
  }
  return unique;
}

export function deriveAdvanceSummaryFromGroups(groups, refDateStr = '2026-12-07', fiscalYear = 2026) {
  const ref = refDateStr instanceof Date ? refDateStr : (parseDateVN(refDateStr) || new Date(fiscalYear, 11, 7));
  const out = [];
  for (const g of groups || []) {
    let du = 0, u3 = 0, m36c = 0, m36p = 0, m69c = 0, m69p = 0, o9c = 0, o9p = 0;
    let oldest = null, maxM = 0;
    const lotTuples = [];
    for (const l of g.lots || []) {
      const amt = Math.round(Number(l.amt) || 0);
      if (amt === 0) continue;
      const dt = parseDateVN(l.date);
      const isCur = String(l.namKHV || '').trim() === String(fiscalYear);
      du += amt;
      if (dt && (!oldest || dt < oldest)) oldest = dt;
      const mo = dt ? tinhSoThang(dt, ref) : 0;
      if (mo > maxM) maxM = mo;
      lotTuples.push([l.date, amt, l.namKHV || '']);
      if (mo < 3) u3 += amt;
      else if (mo < 6) { if (isCur) m36c += amt; else m36p += amt; }
      else if (mo < 9) { if (isCur) m69c += amt; else m69p += amt; }
      else { if (isCur) o9c += amt; else o9p += amt; }
    }
    if (du === 0) continue;
    const srcKeys = Object.entries(g.sources || {}).filter(([, v]) => Math.abs(v) > 0).map(([k]) => k);
    out.push({
      id: g.id,
      unit: g.unit || 'nv1',
      maDA: g.maDA,
      tenDA: g.tenDA,
      hmTm: g.hmTm,
      namKHV: Array.from(new Set((g.lots || []).filter((l) => l.amt !== 0).map((l) => String(l.namKHV || '')))).filter(Boolean).join(', '),
      maNDKT: g.maNDKT,
      nguon: srcKeys.join(','),
      investor: g.investor || 'Chưa xác định CĐT',
      baselineDu: Math.round(g.baselineDu || 0),
      tu: Math.round((g.baselineTu || 0) + (g.newTu || 0)),
      th: Math.round((g.baselineHu || 0) + (g.baselineNt || 0) + (g.newHu || 0) + (g.newNt || 0)),
      newTu: Math.round(g.newTu || 0),
      newHu: Math.round(g.newHu || 0),
      newNt: Math.round(g.newNt || 0),
      newDc: Math.round(g.newDc || 0),
      ngayBD: oldest ? fmtDateVN(oldest) : '',
      du: Math.round(du),
      u3: Math.round(u3),
      m36c: Math.round(m36c),
      m36p: Math.round(m36p),
      m69c: Math.round(m69c),
      m69p: Math.round(m69p),
      o9c: Math.round(o9c),
      o9p: Math.round(o9p),
      months: maxM,
      lots: lotTuples,
      is9251: String(g.maNDKT || '') === '9251',
    });
  }
  out.sort((a, b) => b.du - a.du);
  return out;
}

export function computePurgeEligibility(groups, refDateStr = '2026-12-27') {
  const ref = refDateStr instanceof Date ? refDateStr : (parseDateVN(refDateStr) || new Date());
  const byProj = new Map();
  for (const g of groups || []) {
    const maDA = cleanText(g.maDA || extractMaDaFromHm(g.hmTm));
    if (!maDA) continue;
    const du = g.lots ? computeGroupDuVnd(g) : Math.round(Number(g.du) || 0);
    if (!byProj.has(maDA)) {
      byProj.set(maDA, { maDA, tenDA: g.tenDA || '', totalDu: 0, groupCount: 0, maxSettledAt: '', allHaveSettled: true });
    }
    const p = byProj.get(maDA);
    p.groupCount++;
    p.totalDu += du;
    if (!p.tenDA && g.tenDA) p.tenDA = g.tenDA;
    if (du !== 0 || !g.settledAt) p.allHaveSettled = false;
    else if (g.settledAt > p.maxSettledAt) p.maxSettledAt = g.settledAt;
  }
  const out = [];
  for (const p of byProj.values()) {
    if (p.totalDu !== 0) continue;
    let daysZero = 0;
    if (p.maxSettledAt) {
      const sd = parseDateVN(p.maxSettledAt);
      if (sd) daysZero = Math.floor((ref.getTime() - sd.getTime()) / 86400000);
    }
    out.push({
      maDA: p.maDA,
      tenDA: p.tenDA,
      groupCount: p.groupCount,
      settledAt: p.maxSettledAt || '',
      daysZero,
      eligible: p.allHaveSettled && daysZero >= 365,
    });
  }
  out.sort((a, b) => b.daysZero - a.daysZero);
  return out;
}

export function parseAdvancesV6Workbook(file, opts = {}) {
  const {
    fiscalYear = 2026,
    codeToInvestor = {},
    investorOverrides = {},
    unit = 'nv1',
  } = opts;
  const wb = readXlsxWorkbook(file.buffer);
  const findSheet = (target) => wb.sheetNames.find((s) => normKey(s) === normKey(target));
  const thName = findSheet('TH');
  const pldName = findSheet('PHAN_LOAI_DU');
  if (!thName || !pldName) {
    throw new Error('File mốc Dư tạm ứng v6 cần có đủ sheet TH và PHAN_LOAI_DU.');
  }

  const thRows = (wb.sheets[thName] || []).map((r) => r.map((c) => c?.v ?? ''));
  const pldRows = (wb.sheets[pldName] || []).map((r) => r.map((c) => c?.v ?? ''));
  const refDateObj = parseDateVN(thRows[1]?.[14]) || parseDateVN(pldRows[1]?.[11]) || new Date(fiscalYear, 11, 7);
  const refDate = fmtDateISO(refDateObj);

  // Map project name from PHAN_LOAI_DU
  const nameByPair = new Map();
  let pldTotalVnd = 0;
  for (let i = 5; i < pldRows.length; i++) {
    const r = pldRows[i] || [];
    const hm = cleanText(r[1]);
    if (!hm || normKey(hm).startsWith('tong cong')) continue;
    const ndkt = cleanText(r[3]);
    nameByPair.set(`${hm}||${ndkt}`, cleanText(r[2]));
    pldTotalVnd += Math.round(parseNum(r[4]));
  }

  // Parse auxiliary sheets (TU, HU, NT) for dedup keys, source breakdown, names, and maxNgayCT
  const dedupKeys = [];
  const dedupSet = new Set();
  const sourcesByPair = new Map();
  const nameByMaDa = new Map();
  const lastClearDateByPair = new Map();
  const maxDates = { tu: '', hu: '', nt: '' };
  let tuCount = 0, huCount = 0, ntCount = 0;

  const parseAuxSheet = (sheetName, kind) => {
    const found = findSheet(sheetName);
    if (!found) return;
    const rows = (wb.sheets[found] || []).slice(1).map((r) => r.map((c) => c?.v ?? ''));
    for (const r of rows) {
      if (!r.some((x) => String(x ?? '').trim() !== '')) continue;
      if (kind === 'tu') tuCount++;
      else if (kind === 'hu') huCount++;
      else ntCount++;
      const soCT = cleanText(r[2]);
      const dt = parseDateVN(r[4]);
      const iso = dt ? fmtDateISO(dt) : '';
      if (iso && iso > maxDates[kind]) maxDates[kind] = iso;
      const maDA = cleanText(r[6]);
      const tenDA = cleanText(r[7]);
      const hmTm = cleanText(r[8]);
      const maNDKT = cleanText(r[11]);
      const nguon = cleanText(r[19]).replace(/^0+/, '') || '0';
      const amt = Math.round(parseNum(r[26]));
      if (maDA && tenDA && !nameByMaDa.has(maDA)) nameByMaDa.set(maDA, tenDA);
      const dk = buildAdvanceDedupKey({ soCT, maDA, hmTm, maNDKT, nguon, amt });
      if (!dedupSet.has(dk)) { dedupSet.add(dk); dedupKeys.push(dk); }
      if (hmTm) {
        const pk = `${hmTm}||${maNDKT}`;
        if (!sourcesByPair.has(pk)) sourcesByPair.set(pk, {});
        const sm = sourcesByPair.get(pk);
        const signed = kind === 'tu' ? amt : -amt;
        sm[nguon] = Math.round((sm[nguon] || 0) + signed);
        if (kind !== 'tu' && iso && iso > (lastClearDateByPair.get(pk) || '')) {
          lastClearDateByPair.set(pk, iso);
        }
      }
    }
  };
  parseAuxSheet('TU', 'tu');
  parseAuxSheet('HU', 'hu');
  parseAuxSheet('NT', 'nt');

  const maxVoucherDate = [maxDates.tu, maxDates.hu, maxDates.nt].filter(Boolean).sort().slice(-1)[0] || refDate;

  // Parse 1713-2 baseline reference total if present
  let c1713RefTotal = 0;
  const s1713Name = findSheet('1713-2');
  if (s1713Name) {
    for (const r of (wb.sheets[s1713Name] || []).slice(1)) {
      c1713RefTotal += Math.round(parseNum(r?.[14]?.v));
    }
  }

  // Parse TH into exact (hmTm, maNDKT) groups and reconstruct lots matching VBA v6 same-year offset
  const groups = [];
  let curHm = '';
  let curNdkt = '';
  let curTu = [];
  let curHu = [];
  let curNt = [];

  for (let i = 5; i < thRows.length; i++) {
    const r = thRows[i] || [];
    const b = cleanText(r[1]);
    if (b.startsWith('TONG CONG')) break;
    if (b.startsWith('Tong ma:')) { curHm = ''; curNdkt = ''; curTu = []; curHu = []; curNt = []; continue; }
    if (b.startsWith('Cong NDKT')) {
      const ndkt = cleanText(r[2]) || curNdkt;
      const g = Math.round(parseNum(r[6]));
      const j = Math.round(parseNum(r[9]));
      const m = Math.round(parseNum(r[12]));
      const n = Math.round(parseNum(r[13]));
      const clearedByYear = {};
      for (const h of curHu) clearedByYear[h.namKHV] = (clearedByYear[h.namKHV] || 0) + h.amt;
      for (const nt of curNt) clearedByYear[nt.namKHV] = (clearedByYear[nt.namKHV] || 0) + nt.amt;
      const lots = [];
      for (const t of curTu) {
        let avail = clearedByYear[t.namKHV] || 0;
        let rem = 0;
        if (avail >= t.amt - 0.5) {
          clearedByYear[t.namKHV] = avail - t.amt;
        } else {
          rem = t.amt - avail;
          clearedByYear[t.namKHV] = 0;
        }
        if (rem > 0.5) {
          lots.push({ date: t.date, namKHV: t.namKHV, amt: Math.round(rem), origAmt: Math.round(t.amt), nguon: '', soCT: '', source: 'baseline' });
        }
      }
      // Guarantee exact 0 VND parity with TH col N
      const lotSum = lots.reduce((s, l) => s + l.amt, 0);
      const residual = n - lotSum;
      if (residual !== 0 && lots.length > 0) lots[lots.length - 1].amt += residual;

      const maDA = extractMaDaFromHm(curHm);
      const pk = `${curHm}||${ndkt}`;
      const tenDA = nameByPair.get(pk) || nameByMaDa.get(maDA) || curHm;
      const investor = investorOverrides[maDA] || codeToInvestor[maDA] || 'Chưa xác định CĐT';
      const settledAt = n === 0 ? (lastClearDateByPair.get(pk) || refDate) : null;
      const sources = {};
      for (const [sc, val] of Object.entries(sourcesByPair.get(pk) || {})) {
        if (val !== 0) sources[sc] = val;
      }
      groups.push({
        id: `${unit}||${curHm}||${ndkt}`,
        unit,
        maDA,
        tenDA,
        hmTm: curHm,
        maNDKT: ndkt,
        investor,
        is9251: ndkt === '9251',
        baselineTu: g,
        baselineHu: j,
        baselineNt: m,
        baselineDu: n,
        newTu: 0,
        newHu: 0,
        newNt: 0,
        newDc: 0,
        du: n,
        settledAt,
        sources,
        lots,
      });
      curNdkt = ''; curTu = []; curHu = []; curNt = [];
      continue;
    }

    if (b) curHm = b;
    const cNdkt = cleanText(r[2]);
    if (cNdkt) curNdkt = cNdkt;
    const tuAmt = parseNum(r[6]);
    if (r[4] !== '' || tuAmt !== 0) {
      const dt = parseDateVN(r[4]);
      curTu.push({ date: dt ? fmtDateISO(dt) : refDate, namKHV: cleanText(r[5]), amt: tuAmt });
    }
    const huAmt = parseNum(r[9]);
    if (r[7] !== '' || huAmt !== 0) {
      const dt = parseDateVN(r[7]);
      curHu.push({ date: dt ? fmtDateISO(dt) : refDate, namKHV: cleanText(r[8]), amt: huAmt });
    }
    const ntAmt = parseNum(r[12]);
    if (r[10] !== '' || ntAmt !== 0) {
      const dt = parseDateVN(r[10]);
      curNt.push({ date: dt ? fmtDateISO(dt) : refDate, namKHV: cleanText(r[11]), amt: ntAmt });
    }
  }

  const totalOpenVnd = groups.reduce((s, g) => s + g.baselineDu, 0);
  const openGroupCount = groups.filter((g) => g.baselineDu > 0).length;
  const contractCount = new Set(groups.map((g) => g.hmTm)).size;

  const baseline = {
    sourceFile: file.originalname || 'v6.xlsm',
    refDate,
    maxVoucherDate,
    totalOpenVnd,
    pldTotalVnd,
    c1713RefTotal,
    contractCount,
    groupCount: groups.length,
    openGroupCount,
    zeroGroupCount: groups.length - openGroupCount,
  };

  return {
    baseline,
    groups,
    aux: { dedupKeys, tuCount, huCount, ntCount, c1713RefTotal, maxDates },
    advanceSummary: deriveAdvanceSummaryFromGroups(groups, refDate, fiscalYear),
  };
}

export function applyDtkbToAdvances(advancesState, dtkbVouchers, opts = {}) {
  const {
    fiscalYear = 2026,
    cutoffDate = advancesState?.baseline?.maxVoucherDate || '2026-12-04',
    codeToInvestor = {},
    manualHmMap = {},
    dcDecisions = {},
    crossYearChoices = {},
    auxDedupKeys = [],
    trackedUnits = ['nv1'],
  } = opts;

  const trackedSet = new Set(trackedUnits);
  const dedupSet = new Set(auxDedupKeys || []);
  const groups = JSON.parse(JSON.stringify(advancesState?.groups || []));
  const investorOverrides = { ...(advancesState?.investorOverrides || {}) };
  const auditEvents = [...(advancesState?.auditEvents || [])];
  const groupById = new Map(groups.map((g) => [g.id, g]));

  const ensureGroup = (unit, maDA, tenDA, hmTm, maNDKT) => {
    const id = `${unit}||${hmTm}||${maNDKT}`;
    if (!groupById.has(id)) {
      const code = extractMaDaFromHm(hmTm, maDA);
      const ng = {
        id,
        unit,
        maDA: code,
        tenDA: cleanText(tenDA) || code,
        hmTm,
        maNDKT: cleanText(maNDKT),
        investor: investorOverrides[code] || codeToInvestor[code] || 'Chưa xác định CĐT',
        is9251: cleanText(maNDKT) === '9251',
        baselineTu: 0,
        baselineHu: 0,
        baselineNt: 0,
        baselineDu: 0,
        newTu: 0,
        newHu: 0,
        newNt: 0,
        newDc: 0,
        du: 0,
        settledAt: null,
        sources: {},
        lots: [],
      };
      groups.push(ng);
      groupById.set(id, ng);
    }
    return groupById.get(id);
  };

  const preview = {
    appliedTu: [],
    appliedHu: [],
    appliedNt: [],
    appliedDc: [],
    missingHmTm: [],
    unmatchedYear: [],
    dcPending: [],
    skippedDuplicates: 0,
    skippedNonTrackedUnit: 0,
    skippedBeforeCutoff: 0,
  };

  const deductFifoSameYear = (g, amtVnd, targetYear) => {
    const avail = (g.lots || [])
      .filter((l) => String(l.namKHV || '') === String(targetYear) && l.amt > 0)
      .reduce((s, l) => s + l.amt, 0);
    if (avail < amtVnd) return false;
    let rem = amtVnd;
    g.lots.sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')));
    for (const l of g.lots) {
      if (rem <= 0) break;
      if (String(l.namKHV || '') !== String(targetYear) || l.amt <= 0) continue;
      const used = Math.min(l.amt, rem);
      l.amt = Math.round(l.amt - used);
      rem = Math.round(rem - used);
    }
    g.lots = g.lots.filter((l) => l.amt !== 0);
    return true;
  };

  const addSource = (g, nguon, signedAmt) => {
    const sc = cleanText(nguon).replace(/^0+/, '') || '0';
    g.sources = g.sources || {};
    g.sources[sc] = Math.round((g.sources[sc] || 0) + signedAmt);
  };

  for (const v of dtkbVouchers || []) {
    const unit = v.u || 'nv1';
    if (!trackedSet.has(unit)) { preview.skippedNonTrackedUnit++; continue; }
    const sheet = String(v.sheet || '').trim();
    const ngayCT = String(v.ngayCT || '').trim();
    if (!ngayCT || (cutoffDate && ngayCT <= cutoffDate)) { preview.skippedBeforeCutoff++; continue; }
    const amtVnd = Math.round(Number(v.amtVnd) || 0);
    if (amtVnd === 0) continue;

    const loaiNorm = normKey(v.loai || '');
    const isTu = sheet === 'C301' && loaiNorm.includes('tam ung');
    const isHu = sheet === 'C302';
    const isNt = sheet === 'C205a' && isAdvanceC205a(v);
    const isDc = sheet === 'DC' && isAdvanceDC(v);
    if (!isTu && !isHu && !isNt && !isDc) continue;

    const vKey = v.id || buildAdvanceDedupKey({ soCT: v.soCT, maDA: v.maDA, hmTm: v.hmTm, maNDKT: v.maNDKT, nguon: v.nguon, amt: amtVnd });
    const origDk = buildAdvanceDedupKey({ soCT: v.soCT, maDA: v.maDA, hmTm: v.hmTm, maNDKT: v.maNDKT, nguon: v.nguon, amt: amtVnd });
    if (dedupSet.has(origDk)) { preview.skippedDuplicates++; continue; }

    const resolvedHm = cleanText(v.hmTm || manualHmMap[vKey] || manualHmMap[origDk] || '');
    if (!resolvedHm) {
      preview.missingHmTm.push({
        id: origDk,
        sheet,
        u: unit,
        soCT: cleanText(v.soCT),
        ngayCT,
        maDA: cleanText(v.maDA),
        tenDA: cleanText(v.tenDA),
        maNDKT: cleanText(v.maNDKT),
        nguon: cleanText(v.nguon),
        namKHV: cleanText(v.namKHV),
        loai: cleanText(v.loai),
        amtVnd,
        suggestions: findHmSuggestions(groups, v.maDA, v.maNDKT),
      });
      continue;
    }

    if (isDc) {
      const dec = dcDecisions[vKey] || dcDecisions[origDk] || '';
      if (!dec) {
        preview.dcPending.push({
          id: origDk,
          sheet,
          u: unit,
          soCT: cleanText(v.soCT),
          ngayCT,
          maDA: cleanText(v.maDA),
          tenDA: cleanText(v.tenDA),
          hmTm: resolvedHm,
          maNDKT: cleanText(v.maNDKT),
          nguon: cleanText(v.nguon),
          namKHV: cleanText(v.namKHV),
          loai: cleanText(v.loai),
          amtVnd,
        });
        continue;
      }
      if (dec === 'skip') { dedupSet.add(origDk); continue; }
      const g = ensureGroup(unit, v.maDA, v.tenDA, resolvedHm, v.maNDKT);
      const effective = dec === 'reduce' ? -Math.abs(amtVnd) : (dec === 'increase' ? Math.abs(amtVnd) : amtVnd);
      if (effective > 0) {
        g.lots.push({ date: ngayCT, namKHV: cleanText(v.namKHV), amt: effective, origAmt: effective, nguon: cleanText(v.nguon), soCT: cleanText(v.soCT), source: 'dc' });
        g.settledAt = null;
      } else {
        const ok = deductFifoSameYear(g, Math.abs(effective), cleanText(v.namKHV));
        if (!ok) {
          preview.unmatchedYear.push({
            id: origDk, sheet, u: unit, soCT: cleanText(v.soCT), ngayCT, maDA: cleanText(v.maDA), tenDA: cleanText(v.tenDA),
            hmTm: resolvedHm, maNDKT: cleanText(v.maNDKT), nguon: cleanText(v.nguon), namKHV: cleanText(v.namKHV), loai: cleanText(v.loai), amtVnd: effective,
            availableYears: Array.from(new Set(g.lots.filter((l) => l.amt > 0).map((l) => l.namKHV))),
          });
          continue;
        }
      }
      g.newDc = Math.round((g.newDc || 0) + effective);
      addSource(g, v.nguon, effective);
      g.du = computeGroupDuVnd(g);
      if (g.du === 0 && !g.settledAt) g.settledAt = ngayCT;
      dedupSet.add(origDk);
      preview.appliedDc.push({ soCT: v.soCT, hmTm: resolvedHm, maNDKT: v.maNDKT, amtVnd: effective, ngayCT });
      auditEvents.unshift({ ts: new Date().toISOString(), kind: 'DC', soCT: v.soCT, hmTm: resolvedHm, maNDKT: v.maNDKT, amtVnd: effective, ngayCT });
      continue;
    }

    const g = ensureGroup(unit, v.maDA, v.tenDA, resolvedHm, v.maNDKT);
    if (isTu) {
      g.lots.push({ date: ngayCT, namKHV: cleanText(v.namKHV), amt: amtVnd, origAmt: amtVnd, nguon: cleanText(v.nguon), soCT: cleanText(v.soCT), source: 'dtkb' });
      g.newTu = Math.round((g.newTu || 0) + amtVnd);
      addSource(g, v.nguon, amtVnd);
      g.du = computeGroupDuVnd(g);
      if (g.du !== 0) g.settledAt = null;
      dedupSet.add(origDk);
      preview.appliedTu.push({ soCT: v.soCT, hmTm: resolvedHm, maNDKT: v.maNDKT, amtVnd, ngayCT });
      auditEvents.unshift({ ts: new Date().toISOString(), kind: 'TU', soCT: v.soCT, hmTm: resolvedHm, maNDKT: v.maNDKT, amtVnd, ngayCT });
    } else if (isHu || isNt) {
      const targetYear = crossYearChoices[vKey] || crossYearChoices[origDk] || cleanText(v.namKHV);
      if (amtVnd > 0) {
        const ok = deductFifoSameYear(g, amtVnd, targetYear);
        if (!ok) {
          preview.unmatchedYear.push({
            id: origDk, sheet, u: unit, soCT: cleanText(v.soCT), ngayCT, maDA: cleanText(v.maDA), tenDA: cleanText(v.tenDA),
            hmTm: resolvedHm, maNDKT: cleanText(v.maNDKT), nguon: cleanText(v.nguon), namKHV: cleanText(v.namKHV), loai: cleanText(v.loai), amtVnd,
            availableYears: Array.from(new Set(g.lots.filter((l) => l.amt > 0).map((l) => l.namKHV))),
          });
          continue;
        }
      } else {
        // Negative HU/NT reversal restores the open balance (never Math.abs!)
        const restore = Math.abs(amtVnd);
        g.lots.push({ date: ngayCT, namKHV: targetYear, amt: restore, origAmt: restore, nguon: cleanText(v.nguon), soCT: cleanText(v.soCT), source: isHu ? 'hu_rev' : 'nt_rev' });
        g.settledAt = null;
      }
      if (isHu) {
        g.newHu = Math.round((g.newHu || 0) + amtVnd);
        preview.appliedHu.push({ soCT: v.soCT, hmTm: resolvedHm, maNDKT: v.maNDKT, amtVnd, ngayCT });
      } else {
        g.newNt = Math.round((g.newNt || 0) + amtVnd);
        preview.appliedNt.push({ soCT: v.soCT, hmTm: resolvedHm, maNDKT: v.maNDKT, amtVnd, ngayCT });
      }
      addSource(g, v.nguon, -amtVnd);
      g.du = computeGroupDuVnd(g);
      if (g.du === 0 && !g.settledAt) g.settledAt = ngayCT;
      dedupSet.add(origDk);
      auditEvents.unshift({ ts: new Date().toISOString(), kind: isHu ? 'HU' : 'NT', soCT: v.soCT, hmTm: resolvedHm, maNDKT: v.maNDKT, amtVnd, ngayCT });
    }
  }

  for (const g of groups) g.du = computeGroupDuVnd(g);

  const nextState = {
    baseline: advancesState?.baseline || null,
    groups,
    pendingReview: {
      missingHmTm: preview.missingHmTm,
      unmatchedYear: preview.unmatchedYear,
      dcPending: preview.dcPending,
    },
    investorOverrides,
    auditEvents: auditEvents.slice(0, 200),
    advanceSummary: deriveAdvanceSummaryFromGroups(groups, advancesState?.baseline?.refDate || `${fiscalYear}-12-07`, fiscalYear),
  };

  return { nextState, preview, nextDedupKeys: Array.from(dedupSet) };
}

function tokenSetForMatch(s) {
  const stop = new Set(['du', 'an', 'dau', 'tu', 'xay', 'dung', 'cong', 'trinh', 'tinh', 'thai', 'nguyen', 'bac', 'kan', 'huyen', 'xa', 'thi', 'tran', 'phuong', 'cua', 'va', 'cac', 'cho', 'tai', 'giai', 'doan', 'nam', 'so', 'khu', 'vuc']);
  return new Set(normKey(s).split(' ').filter((t) => t.length > 1 && !stop.has(t)));
}
function jaccardScore(a, b) {
  const ta = tokenSetForMatch(a), tb = tokenSetForMatch(b);
  if (!ta.size || !tb.size) return 0;
  let inter = 0;
  ta.forEach((x) => { if (tb.has(x)) inter++; });
  return inter / Math.max(ta.size, tb.size);
}

function detectSheetUnitDivisor(aoa) {
  for (let i = 0; i < Math.min(10, aoa.length); i++) {
    const joined = (aoa[i] || []).map((x) => normKey(x)).join(' ');
    if (joined.includes('ty dong')) return 1 / 1000; // Convert Tỷ đồng -> Triệu đồng
    if (joined.includes('trieu dong') || joined.includes('trd')) return 1;
    if (/\bdvt\b.*\bdong\b|\bdon vi tinh\b.*\bdong\b|\bvnd\b/.test(joined) && !joined.includes('trieu') && !joined.includes('ty')) {
      return 1e6; // Convert Đồng -> Triệu đồng
    }
  }
  return 1; // Default Triệu đồng
}

function isLikelyInvestorRow(name, hasNums, hasCode) {
  if (hasCode || hasNums) return false;
  const nm = normKey(name);
  if (!nm || nm.length < 4) return false;
  if (nm === 'tong' || nm === 'tong so' || nm === 'tong cong' || nm.startsWith('tong cong ')) return false;
  if (/^(ban quan ly|bqlda|ubnd|so |bo |cong an|bo chi huy|van phong|trung tam|vien |truong |benh vien|chi cuc|kho bac|dai |hoi |uy ban|cong ty|thanh uy|huyen uy|tinh uy)/.test(nm)) {
    return true;
  }
  return false;
}

function detectSectionHint(text) {
  const nm = normKey(text);
  if (!nm) return null;
  if (nm.includes('keo dai') || nm.includes('chuyen nguon') || nm.includes('khvkd') || nm.includes('nam truoc')) return 'kd';
  if (nm.includes('su dung dat') || nm.includes('tien dat') || nm.includes('nguon dat') || nm.includes('thu tien sdd')) return 'dat';
  if (nm.includes('xdcb') || nm.includes('xo so') || nm.includes('tap trung') || nm.includes('nguon khac') || nm.includes('ho tro') || nm.includes('du phong') || nm.includes('oda') || nm.includes('vay lai')) return 'khac';
  return null;
}

function parseSingleKHVSheet(aoa, sheetName, fiscalYear, modeHint = 'auto') {
  if (!aoa || !aoa.length) return { rows: [], rawRows: [], investors: [], hdrInfo: { cols: [], sampleRow: [], qdCols: [], hasExplicitKd: false, hasExplicitCur: false } };

  const divisor = detectSheetUnitDivisor(aoa);
  let hdrIdx = -1;
  for (let i = 0; i < Math.min(20, aoa.length); i++) {
    const joined = (aoa[i] || []).map((x) => normKey(x)).join('|');
    if (
      (joined.includes('ten du an') || joined.includes('du an') || joined.includes('noi dung') || joined.includes('danh muc')) &&
      (joined.includes('ma du an') || joined.includes('ma da') || joined.includes('chu dau tu') || joined.includes('tong') || joined.includes('quyet dinh') || /\bqd\b/.test(joined) || /\d{3,5}\s*[-–/]\s*\d{1,2}\/\d{1,2}\/\d{4}/.test(String((aoa[i] || []).join(' '))))
    ) {
      hdrIdx = i;
      break;
    }
  }
  if (hdrIdx < 0) hdrIdx = 0;

  const hdrOrig = (aoa[hdrIdx] || []).map((x) => cleanText(x));
  const subOrig = (aoa[hdrIdx + 1] || []).map((x) => cleanText(x));
  const hdrRaw = hdrOrig.map((x) => normKey(x));
  const subHdrRaw = subOrig.map((x) => normKey(x));
  const subLooksLikeSubHeader = subHdrRaw.some((x) =>
    x === 'dat' || x === 'khac' || x.includes('nguon dat') || x.includes('nguon khac') ||
    x.includes('keo dai') || x.includes('nam nay') || x.includes(`nam ${fiscalYear}`) ||
    /^\d{2,5}\s*[-–/]/.test(subOrig.join(' ')) || x.includes('thanh toan') || x.includes('so tien')
  ) && !subOrig.some((x) => /^\d{7}$/.test(x.replace(/\.0$/, '')));

  const maxCols = Math.max(hdrRaw.length, subLooksLikeSubHeader ? subHdrRaw.length : 0);
  const colsOrig = Array.from({ length: maxCols }, (_, i) => {
    const h = hdrOrig[i] || '';
    const s = subLooksLikeSubHeader ? (subOrig[i] || '') : '';
    return [h, s].filter(Boolean).join(' ').trim();
  });
  const cols = colsOrig.map((x) => normKey(x));

  const findCol = (preds) => cols.findIndex((c) => c && preds.some((fn) => fn(c)));
  const cName = findCol([(c) => c.includes('ten du an'), (c) => c.includes('danh muc') || c.includes('noi dung') || c.includes('chuong trinh')]);
  const cCode = findCol([(c) => c.includes('ma du an') || c.includes('ma da') || c.includes('ma so da') || c === 'ma']);
  const cInv = findCol([(c) => c.includes('chu dau tu') || c === 'cdt' || c.includes('don vi')]);
  const cKd = findCol([(c) => (c.includes('keo dai') || c.includes('khvkd') || c.includes(`khv ${fiscalYear - 1}`) || c.includes(`kh ${fiscalYear - 1}`)) && !c.includes('thanh toan') && !c.includes('giai ngan') && !c.includes('con lai')]);
  const cDat = findCol([(c) => (c.includes('nguon dat') || c.includes('sd dat') || c.includes('tien su dung dat') || c === 'dat') && !c.includes('thanh toan') && !c.includes('con lai')]);
  const cKhac = findCol([(c) => (c.includes('nguon khac') || c.includes('ngan sach khac') || c === 'khac') && !c.includes('thanh toan') && !c.includes('con lai')]);
  const cCur = findCol([(c) => (c.includes(`khv ${fiscalYear}`) || c.includes(`nam ${fiscalYear}`) || c.includes('khv nam nay') || c.includes('ke hoach von nam')) && !c.includes('dat') && !c.includes('khac') && !c.includes('thanh toan') && !c.includes('con lai') && !c.includes('keo dai')]);
  const cTotal = findCol([(c) => (c.includes('tong khv') || c.includes('tong cong') || c === 'tong' || c.includes('tong so') || c.includes('tong ke hoach') || c === 'ke hoach') && !c.includes('thanh toan') && !c.includes('con lai')]);
  const cNote = findCol([(c) => c.includes('ghi chu') || c.includes('nhan xet')]);

  if (cName < 0) return { rows: [], rawRows: [], investors: [], missingNameCol: true, hdrInfo: { cols: colsOrig.slice(0, 12), sampleRow: [], qdCols: [], hasExplicitKd: false, hasExplicitCur: false } };

  // Detect QĐ (decision-ledger) columns: e.g. "2482 - 26/12/2025", "3874 - 07/12/2026", "QĐ 3071/2026"
  const reservedCols = new Set([cName, cCode, cInv, cKd, cDat, cKhac, cCur, cTotal, cNote].filter((x) => x >= 0));
  const qdCols = [];
  for (let ci = 0; ci < colsOrig.length; ci++) {
    if (reservedCols.has(ci)) continue;
    const orig = colsOrig[ci] || '';
    const nk = cols[ci] || '';
    if (!orig) continue;
    if (nk === 'tt' || nk === 'stt' || nk.includes('nam khv') || nk.includes('ty le') || nk.includes('phan tram') || nk.includes('con lai') || nk.includes('thanh toan') || nk.includes('giai ngan')) continue;
    const isQdPattern =
      /\d{2,5}\s*[-–/]\s*\d{1,2}\/\d{1,2}\/\d{2,4}/.test(orig) ||
      /\d{2,5}\s*[-–/]\s*(?:qd|qđ)/i.test(orig) ||
      /\b(?:qd|qđ|quyet dinh)\b/i.test(orig) ||
      /\b202\d\b/.test(orig) ||
      (/\b\d{3,5}\b/.test(orig) && !nk.includes('ma '));
    if (isQdPattern) qdCols.push({ col: ci, label: orig });
  }

  const startRow = hdrIdx + (subLooksLikeSubHeader ? 2 : 1);
  const sampleRow = (aoa[startRow] || []).slice(0, 12).map((x) => cleanText(x));

  const rows = [];
  const rawRows = [];
  const investors = [];
  let curInvestor = 'Chưa xác định CĐT';
  let curSection = modeHint === 'kd' ? 'kd' : (modeHint === 'cur' ? 'khac' : 'khac');
  let curSrcLabel = '';

  for (let i = startRow; i < aoa.length; i++) {
    const r = aoa[i] || [];
    const name = cleanText(r[cName]);
    const rawCode = cCode >= 0 ? cleanText(r[cCode]).replace(/\.0$/, '') : '';
    const code = /^\d{5,12}$/.test(rawCode) ? rawCode : '';
    const rowInv = cInv >= 0 ? cleanText(r[cInv]) : '';
    const rowNote = cNote >= 0 ? cleanText(r[cNote]) : '';

    if (!name && !code) continue;
    const nmNorm = normKey(name);
    if (nmNorm === 'tong' || nmNorm === 'tong so' || nmNorm === 'tong cong' || nmNorm.startsWith('tong cong ') || nmNorm === 'cong') continue;

    // Extract explicit columns
    let vKd = cKd >= 0 ? parseNum(r[cKd]) / divisor : 0;
    let vDat = cDat >= 0 ? parseNum(r[cDat]) / divisor : 0;
    let vKhac = cKhac >= 0 ? parseNum(r[cKhac]) / divisor : 0;
    let vCur = cCur >= 0 ? parseNum(r[cCur]) / divisor : 0;
    const vTot = cTotal >= 0 ? parseNum(r[cTotal]) / divisor : 0;

    // Extract QĐ decision columns if present
    const decs = [];
    let qdSum = 0;
    for (const qc of qdCols) {
      const val = parseNum(r[qc.col]) / divisor;
      if (Math.abs(val) > 1e-9) {
        qdSum += val;
        decs.push({ qd: qc.label, amt: Number(val.toFixed(6)) });
      }
    }

    const rowHasNums =
      Math.abs(vKd) > 1e-6 || Math.abs(vDat) > 1e-6 || Math.abs(vKhac) > 1e-6 ||
      Math.abs(vCur) > 1e-6 || Math.abs(vTot) > 1e-6 || Math.abs(qdSum) > 1e-6;

    // Check section / source subtotal rows (Roman numeral / letter headers in name OR TT col even when subtotal nums exist)
    const secHint = detectSectionHint(name);
    const ttColVal = cleanText(r[0]);
    const isRomanOrLetterHdr = /^(i|ii|iii|iv|v|vi|a|b|c)[\.\)\s]/i.test(name.trim()) || (cName !== 0 && /^(i|ii|iii|iv|v|vi|vii|viii|ix|x|a|b|c|d)[\.\)]?$/i.test(ttColVal));
    if (!code && !rowInv && isRomanOrLetterHdr && secHint) {
      if (modeHint !== 'kd' && modeHint !== 'cur') curSection = secHint;
      else if (secHint === 'dat' || secHint === 'khac') curSection = secHint;
      curSrcLabel = name;
      continue;
    }

    // Check section / source / investor header rows (no code, no numbers)
    if (!code && !rowHasNums) {
      if (secHint && !isLikelyInvestorRow(name, false, false)) {
        if (modeHint !== 'kd' && modeHint !== 'cur') curSection = secHint;
        else if (secHint === 'dat' || secHint === 'khac') curSection = secHint;
        curSrcLabel = name;
        continue;
      }
      if (!rowInv && isLikelyInvestorRow(name, false, false)) {
        curInvestor = name;
        if (!investors.includes(curInvestor)) investors.push(curInvestor);
        continue;
      }
      if (isRomanOrLetterHdr) {
        if (secHint) curSection = secHint;
        curSrcLabel = name;
        continue;
      }
    }

    // Also skip pure subtotal/investor summary lines that have NO code and investor matches name
    if (!code && !rowInv && isLikelyInvestorRow(name, false, false)) {
      curInvestor = name;
      if (!investors.includes(curInvestor)) investors.push(curInvestor);
      continue;
    }

    // Decide bucket when structured columns are empty but QĐ or Total exists
    if (modeHint === 'kd') {
      if (!vKd) vKd = vTot || qdSum;
      vCur = 0; vDat = 0; vKhac = 0;
    } else {
      if (!vCur && (vDat || vKhac)) vCur = vDat + vKhac;
      if (!vKd && !vCur) {
        const fallbackAmt = qdSum || vTot;
        if (Math.abs(fallbackAmt) > 1e-9) {
          // Check row-level hint first (note or src label), else current section
          const rowSec = detectSectionHint(`${rowNote} ${curSrcLabel}`) || curSection;
          if (rowSec === 'kd') vKd = fallbackAmt;
          else if (rowSec === 'dat') { vDat = fallbackAmt; vCur = fallbackAmt; }
          else { vKhac = fallbackAmt; vCur = fallbackAmt; }
        }
      }
    }

    const finalDat = vDat;
    const finalKhac = vKhac || (vCur > 0 ? Math.max(0, vCur - vDat) : 0);
    const investor = rowInv || curInvestor;
    if (investor && !investors.includes(investor)) investors.push(investor);

    // Skip rows that still have neither code nor money nor meaningful name
    if (!code && !rowHasNums) continue;

    rows.push({
      row: i + 1,
      sheet: sheetName,
      name,
      code,
      investor,
      khv25: Number(vKd.toFixed(6)),
      khv26: Number(vCur.toFixed(6)),
      khv26_dat: Number(finalDat.toFixed(6)),
      khv26_khac: Number(finalKhac.toFixed(6)),
      note: rowNote,
      src_grp: curSrcLabel,
      decs,
    });

    rawRows.push({
      row: i + 1,
      sheet: sheetName,
      name,
      code,
      investor,
      src_grp: curSrcLabel,
      sub_cat: '',
      is_land: finalDat > 0 && finalKhac === 0,
      total: Number((vKd + vCur).toFixed(6)),
      decs,
    });
  }

  return {
    rows,
    rawRows,
    investors,
    hdrInfo: {
      cols: colsOrig.slice(0, 12),
      sampleRow,
      qdCols: qdCols.map((q) => q.label),
      hasExplicitKd: cKd >= 0,
      hasExplicitCur: cCur >= 0,
      divisor,
    },
  };
}

function parseMasterLedgerKHVSheet(aoa, sheetName, fiscalYear) {
  const divisor = detectSheetUnitDivisor(aoa);
  let hdrIdx = -1;
  let cName = -1, cCode = -1, cInv = -1, cSrc = -1, cUnit = -1, cTotal = -1, cStt = -1;

  for (let i = 0; i < Math.min(12, aoa.length); i++) {
    const rowNorm = (aoa[i] || []).map((x) => normKey(x));
    const nm = rowNorm.findIndex((c) => c.includes('ten du an') || c.includes('danh muc') || c.includes('noi dung'));
    const sr = rowNorm.findIndex((c) => c === 'nguon von' || c === 'nguon' || c.includes('ma nguon') || c.includes('nguon von'));
    if (nm >= 0 && sr >= 0) {
      hdrIdx = i;
      cName = nm;
      cSrc = sr;
      cCode = rowNorm.findIndex((c) => c.includes('ma du an') || c.includes('ma da') || c.includes('ma so da') || c === 'ma');
      cInv = rowNorm.findIndex((c) => c.includes('chu dau tu') || c === 'cdt');
      if (cInv < 0) cInv = rowNorm.findIndex((c) => c.includes('don vi') && !c.includes('giai ngan') && !c.includes('kbnn'));
      cUnit = rowNorm.findIndex((c, ci) => ci !== cInv && (
        c.includes('don vi giai ngan') || c.includes('dv giai ngan') || c === 'dvgn' || c === 'don vi gn' ||
        c.includes('noi thanh toan') || c.includes('don vi thuc hien') || c === 'kbnn' || c === 'pgd' ||
        (c === 'don vi' && ci !== cInv)
      ));
      cStt = rowNorm.findIndex((c) => c === 'stt' || c === 'tt');
      break;
    }
  }
  if (hdrIdx < 0 || cSrc < 0) return null;

  // Check row above (e.g. R1 in khv.xlsx holds "TỔNG CỘNG" and QĐ decision headers!) and hdrIdx itself
  const aboveRow = hdrIdx > 0 ? (aoa[hdrIdx - 1] || []) : [];
  const hdrRow = aoa[hdrIdx] || [];
  const maxCols = Math.max(aboveRow.length, hdrRow.length);

  const afterSrcStart = cUnit === cSrc + 1 ? cUnit + 1 : cSrc + 1;
  for (let ci = afterSrcStart; ci < maxCols; ci++) {
    if (ci === cUnit) continue;
    const combined = normKey(`${aboveRow[ci] || ''} ${hdrRow[ci] || ''}`);
    if (combined.includes('tong cong') || combined.includes('tong khv') || combined === 'tong' || combined.includes('tong so')) {
      cTotal = ci;
      break;
    }
  }
  if (cTotal < 0) {
    // Fallback: if column right after Nguồn vốn (or Đơn vị GN) is numeric in first data row and has no QĐ pattern, treat it as total
    const cand = afterSrcStart;
    const candLbl = `${aboveRow[cand] || ''} ${hdrRow[cand] || ''}`.trim();
    if (!/\d{2,5}\s*[-–/]\s*\d{1,2}\/\d{1,2}\/\d{2,4}/.test(candLbl)) cTotal = cand;
  }

  // Extract QĐ decision columns strictly after cTotal (ignore blank or '0' headers)
  const decisions = [];
  const qdCols = [];
  const startQdCol = Math.max(afterSrcStart, cTotal >= 0 ? cTotal + 1 : afterSrcStart);
  for (let ci = startQdCol; ci < maxCols; ci++) {
    if (ci === cUnit) continue;
    const rawAbove = cleanText(aboveRow[ci]);
    const rawHdr = cleanText(hdrRow[ci]);
    const label = (rawAbove && rawAbove !== '0' && !/^\d+(\.\d+)?$/.test(rawAbove))
      ? rawAbove
      : ((rawHdr && rawHdr !== '0' && !/^\d+(\.\d+)?$/.test(rawHdr)) ? rawHdr : '');
    if (!label) continue;
    const nk = normKey(label);
    if (nk === 'ghi chu' || nk === 'ty le' || nk === 'con lai') continue;
    const id = `qd_${decisions.length}`;
    decisions.push({ id, label, isCtmtqg: /ctmtqg/i.test(label) });
    qdCols.push({ id, col: ci, label });
  }

  const startRow = hdrIdx + 1;
  const ledgerRows = [];
  const rawRows = [];
  const investors = [];
  const sampleRow = (aoa[startRow] || []).slice(0, 12).map((x) => cleanText(x));

  for (let i = startRow; i < aoa.length; i++) {
    const r = aoa[i] || [];
    const srcRaw = cleanText(r[cSrc]).replace(/\.0$/, '');
    const srcCode = srcRaw.replace(/^0+/, '') || '';
    // In the explicit-source schema, ONLY rows with a numeric source code (e.g. 42, 43, 44, 45, 49, 53, 54) are data rows
    if (!/^\d{1,3}$/.test(srcCode)) continue;

    const stt = cStt >= 0 ? cleanText(r[cStt]).replace(/\.0$/, '') : '';
    const name = cleanText(r[cName]);
    const rawCode = cCode >= 0 ? cleanText(r[cCode]).replace(/\.0$/, '') : '';
    const code = /^\d{5,12}$/.test(rawCode) ? rawCode : '';
    const investor = (cInv >= 0 ? cleanText(r[cInv]) : '') || 'Chưa xác định CĐT';
    const unit = cUnit >= 0 ? normalizeUnitCode(r[cUnit]) : '';

    const amounts = {};
    const decs = [];
    let qdSum = 0;
    for (const qc of qdCols) {
      const val = parseNum(r[qc.col]) / divisor;
      if (Math.abs(val) > 1e-9) {
        const rounded = Number(val.toFixed(6));
        amounts[qc.id] = rounded;
        decs.push({ qd: qc.label, amt: rounded });
        qdSum += rounded;
      }
    }
    const explicitTot = cTotal >= 0 ? parseNum(r[cTotal]) / divisor : 0;
    const total = Number((qdCols.length ? qdSum : explicitTot).toFixed(6));
    if (!name && !code && Math.abs(total) < 1e-9) continue;

    if (investor && !investors.includes(investor)) investors.push(investor);
    const id = `r_${ledgerRows.length + 1}`;
    ledgerRows.push({ id, row: i + 1, stt, name, code, investor, srcCode, unit, amounts, total });

    const bkt = classifySourceCode(srcCode) || 'other';
    rawRows.push({
      id,
      row: i + 1,
      sheet: sheetName,
      name,
      code,
      investor,
      src_grp: srcCode,
      unit,
      sub_cat: '',
      is_land: bkt === 'dat',
      total,
      decs,
    });
  }

  return {
    ledger: { decisions, rows: ledgerRows, fiscalYear },
    rawRows,
    investors,
    hdrInfo: {
      cols: Array.from({ length: Math.min(12, maxCols) }, (_, ci) => cleanText(hdrRow[ci]) || cleanText(aboveRow[ci])),
      sampleRow,
      qdCols: decisions.map((d) => d.label),
      hasExplicitKd: false,
      hasExplicitCur: true,
      hasSourceCol: true,
      divisor,
    },
  };
}

export function rebuildProjectsFromLedger(ledger, existingProjects = [], options = {}) {
  const {
    keepExistingKhvKd = true,
    investorChoice = {},
    missingCodeMap = {},
    diffLookup = new Map(),
  } = options;
  const decisions = Array.isArray(ledger?.decisions) ? ledger.decisions : [];
  const rows = Array.isArray(ledger?.rows) ? ledger.rows : [];
  const decIds = decisions.map((d) => d.id);

  // Authoritative sum per ledger row
  const normalizedRows = rows.map((r, idx) => {
    let total = 0;
    if (r.amounts && typeof r.amounts === 'object') {
      if (decIds.length) {
        for (const id of decIds) total += Number(r.amounts[id] || 0);
      } else {
        for (const v of Object.values(r.amounts)) total += Number(v || 0);
      }
    } else {
      total = Number(r.total || 0);
    }
    total = Number(total.toFixed(6));
    const srcCode = cleanText(r.srcCode).replace(/^0+/, '') || 'other';
    const rowId = r.id || `r_${idx + 1}`;
    const mappedCode = (missingCodeMap && (missingCodeMap[rowId] || missingCodeMap[r.row]))
      ? cleanText(missingCodeMap[rowId] || missingCodeMap[r.row]).replace(/\.0$/, '')
      : '';
    const rawCode = cleanText(r.code).replace(/\.0$/, '');
    const code = /^\d{5,12}$/.test(mappedCode) ? mappedCode : (/^\d{5,12}$/.test(rawCode) ? rawCode : '');
    return {
      ...r,
      id: rowId,
      name: cleanText(r.name),
      code,
      investor: cleanText(r.investor) || 'Chưa xác định CĐT',
      srcCode,
      bucket: classifySourceCode(srcCode) || 'other',
      total,
    };
  });

  // Lookup existing projects for 1-to-1 disbursement + KHVKD preservation
  const existingNv1ByCode = new Map();
  const existingPgdByCode = new Map();
  const existingNv1NoCode = [];
  for (const ep of existingProjects || []) {
    const u = ep.unit || 'nv1';
    if (u === 'nv1') {
      if (ep.code) {
        if (!existingNv1ByCode.has(ep.code)) existingNv1ByCode.set(ep.code, ep);
      } else {
        existingNv1NoCode.push(ep);
      }
    } else if (ep.code) {
      if (!existingPgdByCode.has(ep.code)) existingPgdByCode.set(ep.code, ep);
    }
  }

  // Group coded ledger rows by 7-digit project code; leave uncoded rows separate
  const codedMap = new Map();
  const uncodedRows = [];
  const bySourceTotals = {};
  for (const r of normalizedRows) {
    bySourceTotals[r.srcCode] = Number(((bySourceTotals[r.srcCode] || 0) + r.total).toFixed(4));
    if (r.code) {
      if (!codedMap.has(r.code)) {
        codedMap.set(r.code, {
          code: r.code,
          row: r.row || 0,
          name: r.name,
          investor: r.investor,
          khv26: 0,
          khv26_dat: 0,
          khv26_khac: 0,
          khv_by_src: {},
          sourceRowCount: 0,
        });
      }
      const g = codedMap.get(r.code);
      g.khv26 = Number((g.khv26 + r.total).toFixed(6));
      if (r.bucket === 'dat') g.khv26_dat = Number((g.khv26_dat + r.total).toFixed(6));
      else g.khv26_khac = Number((g.khv26_khac + r.total).toFixed(6));
      g.khv_by_src[r.bucket] = Number(((g.khv_by_src[r.bucket] || 0) + r.total).toFixed(6));
      g.sourceRowCount += 1;
      if (!g.name && r.name) g.name = r.name;
      if (g.investor === 'Chưa xác định CĐT' && r.investor) g.investor = r.investor;
    } else {
      uncodedRows.push(r);
    }
  }

  const consumedNv1Codes = new Set();
  const consumedPgdCodes = new Set();
  const consumedNoCodeIdx = new Set();
  const updatedNv1 = [];
  const updatedPgdOverrides = new Map();
  let pgdLinkedCount = 0;

  for (const g of codedMap.values()) {
    let investor = g.investor;
    if (diffLookup && diffLookup.has(g.code) && investorChoice[g.code] === 'keep_old') {
      investor = diffLookup.get(g.code).oldInvestor;
    }
    if (existingNv1ByCode.has(g.code)) {
      const ex = existingNv1ByCode.get(g.code);
      consumedNv1Codes.add(g.code);
      updatedNv1.push({
        ...ex,
        row: g.row || ex.row || 0,
        name: g.name || ex.name,
        code: g.code,
        investor,
        khv26: g.khv26,
        khv26_dat: g.khv26_dat,
        khv26_khac: g.khv26_khac,
        khv_by_src: g.khv_by_src,
        khv25: keepExistingKhvKd ? (Number(ex.khv25) || 0) : 0,
        unit: 'nv1',
        outsideKhv: false,
        sourceRowCount: g.sourceRowCount,
      });
    } else if (existingPgdByCode.has(g.code)) {
      // Project belongs ONLY to a PGD unit (e.g. 8194062 in gd1) — attach KHV directly there without duplicating into nv1!
      const pgd = existingPgdByCode.get(g.code);
      consumedPgdCodes.add(g.code);
      pgdLinkedCount++;
      updatedPgdOverrides.set(g.code, {
        ...pgd,
        name: g.name || pgd.name,
        investor: investor || pgd.investor,
        khv26: g.khv26,
        khv26_dat: g.khv26_dat,
        khv26_khac: g.khv26_khac,
        khv_by_src: g.khv_by_src,
        khv25: keepExistingKhvKd ? (Number(pgd.khv25) || 0) : 0,
        outsideKhv: false,
        linkedFromKhvLedger: true,
        sourceRowCount: g.sourceRowCount,
      });
    } else {
      updatedNv1.push({
        row: g.row || 0,
        name: g.name,
        code: g.code,
        investor,
        cat: '',
        khv26: g.khv26,
        tt26: 0,
        khv25: 0,
        tt25: 0,
        khv26_dat: g.khv26_dat,
        khv26_khac: g.khv26_khac,
        tt26_dat: 0,
        tt26_khac: 0,
        khv_by_src: g.khv_by_src,
        note: '',
        src: {},
        unit: 'nv1',
        outsideKhv: false,
        sourceRowCount: g.sourceRowCount,
      });
    }
  }

  // Keep uncoded ledger rows separate (do NOT auto-merge); preserve khv25/tt25 by exact normalized name when possible
  for (const r of uncodedRows) {
    const rNorm = normKey(r.name);
    let matchedEx = null;
    if (rNorm) {
      const mIdx = existingNv1NoCode.findIndex((ep, idx) => !consumedNoCodeIdx.has(idx) && normKey(ep.name) === rNorm);
      if (mIdx >= 0) {
        consumedNoCodeIdx.add(mIdx);
        matchedEx = existingNv1NoCode[mIdx];
      }
    }
    const khv_by_src = { [r.bucket]: r.total };
    updatedNv1.push({
      row: r.row || 0,
      name: r.name,
      code: '',
      investor: r.investor,
      cat: matchedEx?.cat || '',
      khv26: r.total,
      tt26: matchedEx ? (Number(matchedEx.tt26) || 0) : 0,
      khv25: (keepExistingKhvKd && matchedEx) ? (Number(matchedEx.khv25) || 0) : 0,
      tt25: matchedEx ? (Number(matchedEx.tt25) || 0) : 0,
      khv26_dat: r.bucket === 'dat' ? r.total : 0,
      khv26_khac: r.bucket === 'dat' ? 0 : r.total,
      tt26_dat: matchedEx ? (Number(matchedEx.tt26_dat) || 0) : 0,
      tt26_khac: matchedEx ? (Number(matchedEx.tt26_khac) || 0) : 0,
      khv_by_src,
      note: matchedEx?.note || '',
      src: matchedEx?.src || {},
      unit: 'nv1',
      outsideKhv: false,
      ledgerRowId: r.id,
      srcCode: r.srcCode,
      sourceRowCount: 1,
    });
  }

  // Preserve existing NV1 projects that only carry KHV kéo dài (khv25) or prior disbursement (tt25/tt26)
  if (keepExistingKhvKd) {
    for (const ep of existingProjects || []) {
      if ((ep.unit || 'nv1') !== 'nv1') continue;
      if (ep.code && consumedNv1Codes.has(ep.code)) continue;
      if (!ep.code) {
        const idx = existingNv1NoCode.indexOf(ep);
        if (idx >= 0 && consumedNoCodeIdx.has(idx)) continue;
      }
      const hasKdOrTt = Math.abs(Number(ep.khv25) || 0) > 1e-9 || Math.abs(Number(ep.tt25) || 0) > 1e-9 || Math.abs(Number(ep.tt26) || 0) > 1e-9;
      if (hasKdOrTt) {
        updatedNv1.push({
          ...ep,
          khv26: 0,
          khv26_dat: 0,
          khv26_khac: 0,
          khv_by_src: {},
          preservedKdOnly: true,
        });
      }
    }
  }

  // Preserve all PGD projects (applying KHV overrides where matched)
  const finalPgd = (existingProjects || [])
    .filter((ep) => (ep.unit || 'nv1') !== 'nv1')
    .map((ep) => (ep.code && updatedPgdOverrides.has(ep.code) ? updatedPgdOverrides.get(ep.code) : ep));

  const projects = [...updatedNv1, ...finalPgd];
  const investorsOrder = Array.from(new Set(updatedNv1.map((p) => p.investor).filter(Boolean)));
  const totalKhv26 = Number(projects.reduce((a, p) => a + (Number(p.khv26) || 0), 0).toFixed(4));
  const totalKhvKd = Number(projects.reduce((a, p) => a + (Number(p.khv25) || 0), 0).toFixed(4));
  const nv1Khv26 = Number(updatedNv1.reduce((a, p) => a + (Number(p.khv26) || 0), 0).toFixed(4));

  return {
    projects,
    nv1Projects: updatedNv1,
    pgdProjects: finalPgd,
    investorsOrder,
    bySourceTotals,
    totalKhv26,
    nv1Khv26,
    totalKhvKd,
    nv1Count: updatedNv1.length,
    pgdLinkedCount,
  };
}

export function processKHVFile(file, prevProjects = [], fiscalYear = 2027, opts = {}) {
  const wb = readXlsxWorkbook(file.buffer);
  if (!wb.sheetNames.length) throw new Error('File KHV rỗng hoặc không đọc được dữ liệu.');

  const isKhvKd = opts.kind === 'khvkd' || /(?:^|[^a-z])khvkd(?:[^a-z]|$)/i.test(String(file.originalname || ''));

  // PRIORITY 1: Master "KHV" (or "KHVKD") sheet with explicit "Nguồn vốn" column (ignore per-source sheets 42..54!)
  const masterSheetName = isKhvKd
    ? (wb.sheetNames.find((s) => normKey(s) === 'khvkd' || normKey(s).includes('keo dai')) || wb.sheetNames.find((s) => normKey(s) === 'khv') || wb.sheetNames[0])
    : wb.sheetNames.find((s) => normKey(s) === 'khv');
  let masterResult = null;
  if (masterSheetName) {
    const aoa = (wb.sheets[masterSheetName] || []).map((r) => r.map((c) => c.v));
    masterResult = parseMasterLedgerKHVSheet(aoa, masterSheetName, fiscalYear);
  }

  let allRawRows = [];
  let allParsed = [];
  let firstHdr = { cols: [], sampleRow: [], qdCols: [] };
  let sheetLabel = '';
  let khv_ledger = null;
  let projects = [];
  let investorsSet = [];
  const codeRawCount = new Map();
  const codeInvestors = new Map();
  const byCode = new Map();

  if (masterResult && masterResult.ledger.rows.length > 0) {
    sheetLabel = masterSheetName;
    khv_ledger = { ...masterResult.ledger, kind: isKhvKd ? 'khvkd' : 'khv' };
    allRawRows = masterResult.rawRows;
    firstHdr = { ...masterResult.hdrInfo, hasExplicitKd: isKhvKd, hasExplicitCur: !isKhvKd };
    investorsSet = [...masterResult.investors];

    for (const r of khv_ledger.rows) {
      const bkt = classifySourceCode(r.srcCode) || 'other';
      const rowUnit = r.unit || 'nv1';
      allParsed.push(r);
      if (r.code) {
        codeRawCount.set(r.code, (codeRawCount.get(r.code) || 0) + 1);
        if (!codeInvestors.has(r.code)) codeInvestors.set(r.code, new Set());
        if (r.investor) codeInvestors.get(r.code).add(r.investor);
        if (!byCode.has(r.code)) {
          const pj = {
            row: r.row, name: r.name, code: r.code, investor: r.investor, cat: '',
            khv26: 0, tt26: 0, khv25: 0, tt25: 0,
            khv26_dat: 0, khv26_khac: 0, tt26_dat: 0, tt26_khac: 0,
            khv_by_src: {}, note: '', src: {}, unit: rowUnit, outsideKhv: false, sourceRowCount: 0,
          };
          byCode.set(r.code, pj);
          projects.push(pj);
        }
        const p = byCode.get(r.code);
        if (isKhvKd) {
          p.khv25 = Number((p.khv25 + r.total).toFixed(6));
        } else {
          p.khv26 = Number((p.khv26 + r.total).toFixed(6));
          if (bkt === 'dat') p.khv26_dat = Number((p.khv26_dat + r.total).toFixed(6));
          else p.khv26_khac = Number((p.khv26_khac + r.total).toFixed(6));
          p.khv_by_src[bkt] = Number(((p.khv_by_src[bkt] || 0) + r.total).toFixed(6));
        }
        if (r.unit) p.unit = r.unit;
        p.sourceRowCount += 1;
        if (!p.name && r.name) p.name = r.name;
        if (p.investor === 'Chưa xác định CĐT' && r.investor) p.investor = r.investor;
      } else {
        // Keep missing-code rows separate so the user decides merges manually!
        projects.push({
          row: r.row, name: r.name, code: '', investor: r.investor, cat: '',
          khv26: isKhvKd ? 0 : r.total, tt26: 0, khv25: isKhvKd ? r.total : 0, tt25: 0,
          khv26_dat: (!isKhvKd && bkt === 'dat') ? r.total : 0,
          khv26_khac: (!isKhvKd && bkt !== 'dat') ? r.total : 0,
          tt26_dat: 0, tt26_khac: 0,
          khv_by_src: isKhvKd ? {} : { [bkt]: r.total }, note: '', src: {}, unit: rowUnit, outsideKhv: false,
          ledgerRowId: r.id, srcCode: r.srcCode, sourceRowCount: 1,
        });
      }
    }
  } else {
    // FALLBACK: Separate KHVKD / KHV{yr} sheets or legacy ledger without Nguồn vốn column
    const kdSheetName = wb.sheetNames.find((s) => {
      const n = normKey(s);
      return n.includes('khvkd') || n.includes('keo dai') || n === `khv${fiscalYear - 1}`;
    });
    const curSheetName = wb.sheetNames.find((s) => {
      const n = normKey(s);
      return (n.includes(String(fiscalYear)) && (n.includes('khv') || n.includes('kh'))) && s !== kdSheetName;
    });

    const parsedSheets = [];
    if (kdSheetName || curSheetName) {
      if (kdSheetName) {
        const aoa = (wb.sheets[kdSheetName] || []).map((r) => r.map((c) => c.v));
        parsedSheets.push({ name: kdSheetName, mode: 'kd', res: parseSingleKHVSheet(aoa, kdSheetName, fiscalYear, 'kd') });
      }
      if (curSheetName) {
        const aoa = (wb.sheets[curSheetName] || []).map((r) => r.map((c) => c.v));
        parsedSheets.push({ name: curSheetName, mode: 'cur', res: parseSingleKHVSheet(aoa, curSheetName, fiscalYear, 'cur') });
      }
    } else {
      const targetSheet = wb.sheetNames.find((s) => normKey(s).includes('khv')) || wb.sheetNames[0];
      const aoa = (wb.sheets[targetSheet] || []).map((r) => r.map((c) => c.v));
      parsedSheets.push({ name: targetSheet, mode: 'auto', res: parseSingleKHVSheet(aoa, targetSheet, fiscalYear, 'auto') });
    }

    allRawRows = parsedSheets.flatMap((ps) => ps.res.rawRows);
    allParsed = parsedSheets.flatMap((ps) => ps.res.rows);
    firstHdr = parsedSheets[0]?.res?.hdrInfo || { cols: [], sampleRow: [], qdCols: [] };
    sheetLabel = parsedSheets.map((ps) => ps.name).join(' + ');

    for (const r of allParsed) {
      if (r.investor && !investorsSet.includes(r.investor)) investorsSet.push(r.investor);
      if (r.code) {
        codeRawCount.set(r.code, (codeRawCount.get(r.code) || 0) + 1);
        if (!codeInvestors.has(r.code)) codeInvestors.set(r.code, new Set());
        if (r.investor) codeInvestors.get(r.code).add(r.investor);

        if (!byCode.has(r.code)) {
          const projObj = {
            row: r.row, name: r.name, code: r.code, investor: r.investor || 'Chưa xác định CĐT', cat: '',
            khv26: 0, tt26: 0, khv25: 0, tt25: 0,
            khv26_dat: 0, khv26_khac: 0, tt26_dat: 0, tt26_khac: 0,
            note: r.note || '', src: {}, unit: 'nv1', outsideKhv: false, sourceRowCount: 0,
          };
          byCode.set(r.code, projObj);
          projects.push(projObj);
        }
        const p = byCode.get(r.code);
        p.khv25 = Number((p.khv25 + r.khv25).toFixed(6));
        p.khv26 = Number((p.khv26 + r.khv26).toFixed(6));
        p.khv26_dat = Number((p.khv26_dat + r.khv26_dat).toFixed(6));
        p.khv26_khac = Number((p.khv26_khac + r.khv26_khac).toFixed(6));
        p.sourceRowCount += 1;
        if (r.note && !p.note.includes(r.note)) p.note = [p.note, r.note].filter(Boolean).join('; ');
        if (!p.name && r.name) p.name = r.name;
        if (p.investor === 'Chưa xác định CĐT' && r.investor) p.investor = r.investor;
      } else {
        projects.push({
          row: r.row, name: r.name, code: '', investor: r.investor || 'Chưa xác định CĐT', cat: '',
          khv26: Number(r.khv26.toFixed(6)), tt26: 0, khv25: Number(r.khv25.toFixed(6)), tt25: 0,
          khv26_dat: Number(r.khv26_dat.toFixed(6)), khv26_khac: Number(r.khv26_khac.toFixed(6)),
          tt26_dat: 0, tt26_khac: 0, note: r.note || '', src: {}, unit: 'nv1', outsideKhv: false, sourceRowCount: 1,
        });
      }
    }
  }

  // Diff vs previous projects
  const prevByCode = new Map();
  for (const p of prevProjects || []) {
    if (p.code) prevByCode.set(cleanText(p.code), p);
  }

  const investorDiffs = [];
  const newProjects = [];
  const missingCodes = [];
  const duplicateCodes = [];

  for (const [code, cnt] of codeRawCount.entries()) {
    if (cnt > 1) {
      const matched = allParsed.filter((r) => r.code === code);
      const mergedProj = byCode.get(code);
      const invs = Array.from(codeInvestors.get(code) || []);
      duplicateCodes.push({
        code,
        count: cnt,
        merged: true,
        mergedKhvTotal: Number(((mergedProj?.khv25 || 0) + (mergedProj?.khv26 || 0)).toFixed(4)),
        names: matched.map((r) => r.name).slice(0, 3),
        multiInvestor: invs.length > 1,
        investors: invs,
      });
    }
  }

  for (const p of projects) {
    if (!p.code) {
      let best = null, bestScore = 0;
      for (const prev of prevProjects || []) {
        if (!prev.code) continue;
        const sc = normKey(prev.name) === normKey(p.name) ? 1 : jaccardScore(prev.name, p.name);
        if (sc > bestScore) { bestScore = sc; best = prev; }
      }
      missingCodes.push({
        row: p.row,
        ledgerRowId: p.ledgerRowId || '',
        name: p.name,
        investor: p.investor,
        srcCode: p.srcCode || '',
        khvTotal: Number((p.khv25 + p.khv26).toFixed(4)),
        suggestedCode: best && bestScore >= 0.7 ? best.code : '',
        matchScore: best && bestScore >= 0.7 ? Math.round(bestScore * 100) : 0,
        matchedName: best && bestScore >= 0.7 ? best.name : '',
      });
      continue;
    }
    const prev = prevByCode.get(p.code);
    if (!prev) {
      newProjects.push({ code: p.code, name: p.name, investor: p.investor, khvTotal: Number((p.khv25 + p.khv26).toFixed(4)) });
    } else if (normKey(prev.investor) !== normKey(p.investor)) {
      investorDiffs.push({
        code: p.code,
        name: p.name,
        oldInvestor: prev.investor,
        newInvestor: p.investor,
        khvTotal: Number((p.khv25 + p.khv26).toFixed(4)),
        suggested: 'use_new',
      });
    }
  }

  const totalKhvCur = Number(projects.reduce((a, p) => a + p.khv26, 0).toFixed(4));
  const totalKhvKd = Number(projects.reduce((a, p) => a + p.khv25, 0).toFixed(4));
  const totalKhvAll = Number((totalKhvCur + totalKhvKd).toFixed(4));
  const zeroKhvBlocked = totalKhvAll <= 0;

  return {
    sheetName: sheetLabel,
    fiscalYear,
    projects,
    khv_rows: allRawRows,
    khv_ledger,
    investors_order: investorsSet,
    zeroKhvBlocked,
    hasKdData: totalKhvKd > 0,
    diagnosticColumns: {
      sheetsFound: wb.sheetNames,
      sheetsParsed: [`${sheetLabel} (${khv_ledger ? 'ledger_nguon_von' : 'fallback'}, ${allParsed.length} dòng)`],
      detectedHeaders: firstHdr.cols,
      detectedQdCols: firstHdr.qdCols,
      sampleRow: firstHdr.sampleRow,
      divisorUsed: firstHdr.divisor || 1,
    },
    summary: {
      rawRowCount: allParsed.length,
      projectCount: projects.length,
      investorCount: investorsSet.length,
      decisionCount: khv_ledger ? khv_ledger.decisions.length : 0,
      totalKhvCur,
      totalKhvKd,
      totalKhvAll,
      mergedDuplicateCount: duplicateCodes.length,
      investorDiffCount: investorDiffs.length,
      newProjectCount: newProjects.length,
      missingCodeCount: missingCodes.length,
      duplicateCodeCount: duplicateCodes.length,
    },
    investorDiffs,
    newProjects,
    missingCodes,
    duplicateCodes,
  };
}
