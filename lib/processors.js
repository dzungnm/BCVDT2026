import { readXlsxWorkbook, writeXlsxWorkbook } from './xlsx-lite.js';

export const UNIT_LABELS = {
  nv1: 'KV VII - NV1',
  gd1: 'PGD số 1',
  gd2: 'PGD số 2',
  gd4: 'PGD số 4',
  gd5: 'PGD số 5',
  gd6: 'PGD số 6',
  gd7: 'PGD số 7',
};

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

export function classifySourceCode(code) {
  const c = cleanText(code).replace(/^0+/, '') || '';
  if (!c || c === '0') return '';
  if (c === '42' || c === '62') return 'xdcb';
  if (c === '43' || c === '63') return 'ht';
  if (c === '44' || c === '64') return 'dat';
  if (c === '45' || c === '65') return 'xoso';
  if (c === '49') return 'duphong';
  if (c === '53') return 'oda';
  if (c === '54') return 'vaylai';
  return 'other';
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

function detectUnit(matrix, filename = '') {
  const b3 = matrix[2]?.[1]?.v ? String(matrix[2][1].v).toLowerCase() : '';
  const combined = `${b3} ${filename.toLowerCase()}`;
  const mPgd = combined.match(/pgd\s*s[ốo]\s*(\d)|gd(\d)/i);
  if (mPgd) return `gd${mPgd[1] || mPgd[2]}`;
  return 'nv1';
}

function formatMoneyRows(rows, moneyCols) {
  return rows.map((r, ri) =>
    r.map((val, ci) => (ri >= 1 && moneyCols.includes(ci) && String(val ?? '').trim() !== '' ? parseNum(val) : (val ?? '')))
  );
}

export function processGDNFiles(files) {
  const delCols = [30, 26, 22, 15, 13, 11, 6, 2, 0];
  let masterHeader = null;
  const allBody = [];
  const rows5354 = [];
  const f53Records = [];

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
    let colNguon = 13;
    header.forEach((h, idx) => {
      const hl = String(h || '').toLowerCase();
      if (hl.includes('nguồn nsnn') || hl.includes('nguon nsnn')) colNguon = idx;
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
        f53Records.push({
          u: unit, c: cleanText(padded[6]), n: cleanText(padded[7]),
          cap: cleanText(padded[9]), t: ng, y: cleanText(padded[16]),
          a: parseNum(padded[19]) / 1e6,
        });
      }
    }
  }

  const hdr = masterHeader || ['STT'];
  const xlsxBuf = writeXlsxWorkbook([
    { name: 'GDN_ALL', rows: formatMoneyRows([hdr, ...allBody], [18, 19]), moneyCols: [18, 19] },
    { name: 'NGUON_53_54', rows: formatMoneyRows([hdr, ...rows5354], [18, 19]), moneyCols: [18, 19] },
  ]);

  const grp = new Map();
  for (const r of f53Records) {
    const k = `${r.u}|${r.c}|${r.cap}|${r.t}|${r.y}`;
    if (!grp.has(k)) grp.set(k, { ...r, cnt: 0, a: 0 });
    const g = grp.get(k);
    g.cnt += 1;
    g.a = Number((g.a + r.a).toFixed(6));
  }

  return {
    totalRows: allBody.length,
    rows5354Count: rows5354.length,
    f53Summary: Array.from(grp.values()),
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
      if (!parsedRecords[sh]) parsedRecords[sh] = [];
      parsedRecords[sh].push({
        u: unit, c: cleanText(outRow[6]), n: cleanText(outRow[7]), s: segs,
        y: cleanText(outRow[23]), amtVnd: parseNum(outRow[26]),
      });
    }
  }

  const sheetNames = Object.keys(created);
  const xlsxBuf = writeXlsxWorkbook([
    ...sheetNames.map((nm) => ({ name: nm, rows: formatMoneyRows(created[nm], [26]), moneyCols: [26] })),
    { name: 'DATA_GOC', rows: formatMoneyRows([finalHeader || ['STT'], ...allDataGoc], [26]), moneyCols: [26] },
  ]);

  const agg = (arr) => {
    const map = new Map();
    for (const r of arr || []) {
      const k = `${r.u}|${r.c}|${r.s.join('.')}|${r.y}`;
      if (!map.has(k)) map.set(k, { u: r.u, c: r.c, n: r.n, s: r.s, y: r.y, cnt: 0, a: 0 });
      const g = map.get(k);
      g.cnt += 1;
      g.a = Number((g.a + r.amtVnd / 1e6).toFixed(6));
    }
    return Array.from(map.values());
  };

  const byUnitStats = {};
  for (const r of parsedRecords.C301 || []) {
    if (!byUnitStats[r.u]) byUnitStats[r.u] = { c301Count: 0, amountMillion: 0 };
    byUnitStats[r.u].c301Count += 1;
    byUnitStats[r.u].amountMillion = Number((byUnitStats[r.u].amountMillion + r.amtVnd / 1e6).toFixed(6));
  }
  const c301Agg = agg(parsedRecords.C301);
  const c205aAgg = agg(parsedRecords.C205a);
  const dcAgg = agg(parsedRecords.DC);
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
    c205aRows: c205aAgg,
    dcRows: dcAgg,
    xlsxBase64: xlsxBuf.toString('base64'),
    filename: 'BCVDT_ChungTu_DTKB_v21.xlsx',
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

export function processTabmisFiles(files) {
  const byProject = {};
  const details = [];
  let totalRows = 0, nonZeroRows = 0, totalKhv = 0, totalTt = 0;

  for (const file of files) {
    const name = file.originalname.toLowerCase();
    let rows = [];
    if (name.endsWith('.tsv') || name.endsWith('.txt') || name.endsWith('.csv')) {
      const text = file.buffer.toString('utf8').replace(/^\uFEFF/, '');
      const sep = name.endsWith('.csv') ? ',' : '\t';
      rows = text.split(/\r?\n/).filter((l) => l.trim() !== '').slice(1).map((l) => l.split(sep));
    } else {
      const wb = readXlsxWorkbook(file.buffer);
      rows = (wb.sheets[wb.sheetNames[0]] || []).slice(1).map((r) => r.map((c) => c.v));
    }
    for (const r of rows) {
      totalRows++;
      const acct = cleanText(r[0]);
      const parts = acct.split('.');
      if (parts.length < 11) continue;
      const tk = parts[1], ndkt = parts[2], cap = parts[3].replace(/^0+/, '') || '0';
      const maDA = parts[4], nguon = parts[10].replace(/^0+/, '') || '0';
      const srcBucket = classifySourceCode(nguon) || 'other';
      const dtoan = parseNum(r[1]) / 1e6, thucTe = parseNum(r[3]) / 1e6, soDu = parseNum(r[4]) / 1e6;
      if (Math.abs(dtoan) < 1e-9 && Math.abs(thucTe) < 1e-9 && Math.abs(soDu) < 1e-9) continue;
      nonZeroRows++;
      if (!byProject[maDA]) byProject[maDA] = { khv: 0, tt: 0, netAdv: 0, bySource: {}, byRawSource: {} };
      const pj = byProject[maDA];
      pj.khv = Number((pj.khv + dtoan).toFixed(6));
      pj.tt = Number((pj.tt + thucTe).toFixed(6));
      totalKhv += dtoan;
      totalTt += thucTe;
      if (!pj.bySource[srcBucket]) pj.bySource[srcBucket] = { khv: 0, tt: 0 };
      pj.bySource[srcBucket].khv = Number((pj.bySource[srcBucket].khv + dtoan).toFixed(6));
      pj.bySource[srcBucket].tt = Number((pj.bySource[srcBucket].tt + thucTe).toFixed(6));
      if (!pj.byRawSource[nguon]) pj.byRawSource[nguon] = { khv: 0, tt: 0 };
      pj.byRawSource[nguon].khv = Number((pj.byRawSource[nguon].khv + dtoan).toFixed(6));
      pj.byRawSource[nguon].tt = Number((pj.byRawSource[nguon].tt + thucTe).toFixed(6));
      if (['1416', '1466', '1713', '1813'].includes(tk)) {
        pj.netAdv = Number((pj.netAdv + thucTe).toFixed(6));
      }
      details.push([file.originalname, acct, tk, ndkt, cap, maDA, nguon, srcBucket, dtoan * 1e6, thucTe * 1e6, soDu * 1e6]);
    }
  }

  const hdr = ['File nguồn', 'Tài khoản', 'TK', 'NDKT', 'Cấp', 'Mã dự án', 'Nguồn', 'Nhóm nguồn', 'Dự toán (Đồng)', 'Thực tế (Đồng)', 'Số dư DT (Đồng)'];
  const xlsxBuf = writeXlsxWorkbook([{ name: 'Tabmis_Clean', rows: [hdr, ...details], moneyCols: [8, 9, 10] }]);
  return {
    totalRows,
    nonZeroRows,
    projectCount: Object.keys(byProject).length,
    totalKhvMillion: Number(totalKhv.toFixed(4)),
    totalTtMillion: Number(totalTt.toFixed(4)),
    byProject,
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
  let cName = -1, cCode = -1, cInv = -1, cSrc = -1, cTotal = -1, cStt = -1;

  for (let i = 0; i < Math.min(12, aoa.length); i++) {
    const rowNorm = (aoa[i] || []).map((x) => normKey(x));
    const nm = rowNorm.findIndex((c) => c.includes('ten du an') || c.includes('danh muc') || c.includes('noi dung'));
    const sr = rowNorm.findIndex((c) => c === 'nguon von' || c === 'nguon' || c.includes('ma nguon') || c.includes('nguon von'));
    if (nm >= 0 && sr >= 0) {
      hdrIdx = i;
      cName = nm;
      cSrc = sr;
      cCode = rowNorm.findIndex((c) => c.includes('ma du an') || c.includes('ma da') || c.includes('ma so da') || c === 'ma');
      cInv = rowNorm.findIndex((c) => c.includes('chu dau tu') || c === 'cdt' || c.includes('don vi'));
      cStt = rowNorm.findIndex((c) => c === 'stt' || c === 'tt');
      break;
    }
  }
  if (hdrIdx < 0 || cSrc < 0) return null;

  // Check row above (e.g. R1 in khv.xlsx holds "TỔNG CỘNG" and QĐ decision headers!) and hdrIdx itself
  const aboveRow = hdrIdx > 0 ? (aoa[hdrIdx - 1] || []) : [];
  const hdrRow = aoa[hdrIdx] || [];
  const maxCols = Math.max(aboveRow.length, hdrRow.length);

  for (let ci = cSrc + 1; ci < maxCols; ci++) {
    const combined = normKey(`${aboveRow[ci] || ''} ${hdrRow[ci] || ''}`);
    if (combined.includes('tong cong') || combined.includes('tong khv') || combined === 'tong' || combined.includes('tong so')) {
      cTotal = ci;
      break;
    }
  }
  if (cTotal < 0) {
    // Fallback: if column right after Nguồn vốn is numeric in first data row and has no QĐ pattern, treat it as total
    const cand = cSrc + 1;
    const candLbl = `${aboveRow[cand] || ''} ${hdrRow[cand] || ''}`.trim();
    if (!/\d{2,5}\s*[-–/]\s*\d{1,2}\/\d{1,2}\/\d{2,4}/.test(candLbl)) cTotal = cand;
  }

  // Extract QĐ decision columns strictly after cTotal (ignore blank or '0' headers)
  const decisions = [];
  const qdCols = [];
  const startQdCol = Math.max(cSrc + 1, cTotal >= 0 ? cTotal + 1 : cSrc + 1);
  for (let ci = startQdCol; ci < maxCols; ci++) {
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
    ledgerRows.push({ id, row: i + 1, stt, name, code, investor, srcCode, amounts, total });

    const bkt = classifySourceCode(srcCode) || 'other';
    rawRows.push({
      id,
      row: i + 1,
      sheet: sheetName,
      name,
      code,
      investor,
      src_grp: srcCode,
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

export function processKHVFile(file, prevProjects = [], fiscalYear = 2027) {
  const wb = readXlsxWorkbook(file.buffer);
  if (!wb.sheetNames.length) throw new Error('File KHV rỗng hoặc không đọc được dữ liệu.');

  // PRIORITY 1: Master "KHV" sheet with explicit "Nguồn vốn" column (ignore per-source sheets 42..54!)
  const masterSheetName = wb.sheetNames.find((s) => normKey(s) === 'khv');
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
    khv_ledger = masterResult.ledger;
    allRawRows = masterResult.rawRows;
    firstHdr = masterResult.hdrInfo;
    investorsSet = [...masterResult.investors];

    for (const r of khv_ledger.rows) {
      const bkt = classifySourceCode(r.srcCode) || 'other';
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
            khv_by_src: {}, note: '', src: {}, unit: 'nv1', outsideKhv: false, sourceRowCount: 0,
          };
          byCode.set(r.code, pj);
          projects.push(pj);
        }
        const p = byCode.get(r.code);
        p.khv26 = Number((p.khv26 + r.total).toFixed(6));
        if (bkt === 'dat') p.khv26_dat = Number((p.khv26_dat + r.total).toFixed(6));
        else p.khv26_khac = Number((p.khv26_khac + r.total).toFixed(6));
        p.khv_by_src[bkt] = Number(((p.khv_by_src[bkt] || 0) + r.total).toFixed(6));
        p.sourceRowCount += 1;
        if (!p.name && r.name) p.name = r.name;
        if (p.investor === 'Chưa xác định CĐT' && r.investor) p.investor = r.investor;
      } else {
        // Keep missing-code rows separate so the user decides merges manually!
        projects.push({
          row: r.row, name: r.name, code: '', investor: r.investor, cat: '',
          khv26: r.total, tt26: 0, khv25: 0, tt25: 0,
          khv26_dat: bkt === 'dat' ? r.total : 0,
          khv26_khac: bkt === 'dat' ? 0 : r.total,
          tt26_dat: 0, tt26_khac: 0,
          khv_by_src: { [bkt]: r.total }, note: '', src: {}, unit: 'nv1', outsideKhv: false,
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
