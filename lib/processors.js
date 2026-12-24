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
    c301Summary: c301Agg,
    c205aRows: c205aAgg,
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

export function processKHVFile(file, prevProjects = [], fiscalYear = 2027) {
  const wb = readXlsxWorkbook(file.buffer);
  // Prefer sheet named KHV or first sheet
  const targetSheet = wb.sheetNames.find((s) => normKey(s).includes('khv')) || wb.sheetNames[0];
  const aoa = (wb.sheets[targetSheet] || []).map((r) => r.map((c) => c.v));
  if (!aoa.length) throw new Error('File KHV rỗng hoặc không đọc được dữ liệu.');

  // Auto-detect header row (first 15 rows containing ten du an / ma du an / chu dau tu)
  let hdrIdx = -1;
  for (let i = 0; i < Math.min(15, aoa.length); i++) {
    const joined = aoa[i].map((x) => normKey(x)).join('|');
    if ((joined.includes('ten du an') || joined.includes('du an')) && (joined.includes('ma du an') || joined.includes('ma da') || joined.includes('chu dau tu') || joined.includes('tong'))) {
      hdrIdx = i;
      break;
    }
  }
  if (hdrIdx < 0) hdrIdx = 0;

  // Combine header row and optional sub-header row
  const hdrRaw = aoa[hdrIdx].map((x) => normKey(x));
  const subHdrRaw = (aoa[hdrIdx + 1] || []).map((x) => normKey(x));
  const maxCols = Math.max(hdrRaw.length, subHdrRaw.length);
  const cols = Array.from({ length: maxCols }, (_, i) => `${hdrRaw[i] || ''} ${subHdrRaw[i] || ''}`.trim());

  const findCol = (preds) => cols.findIndex((c) => preds.some((fn) => fn(c)));
  const cName = findCol([(c) => c.includes('ten du an'), (c) => c.includes('noi dung') || c.includes('danh muc')]);
  const cCode = findCol([(c) => c.includes('ma du an') || c.includes('ma da') || c === 'ma']);
  const cInv = findCol([(c) => c.includes('chu dau tu') || c === 'cdt' || c.includes('don vi')]);
  const cKd = findCol([(c) => c.includes('keo dai') || c.includes('khvkd') || c.includes(String(fiscalYear - 1))]);
  const cDat = findCol([(c) => c.includes('nguon dat') || c.includes('sd dat') || c.includes('tien su dung dat') || c === 'dat']);
  const cKhac = findCol([(c) => c.includes('nguon khac') || c.includes('ngan sach khac') || c.includes('khac')]);
  const cCur = findCol([(c) => (c.includes(`khv ${fiscalYear}`) || c.includes(`nam ${fiscalYear}`) || c.includes('khv nam nay')) && !c.includes('dat') && !c.includes('khac')]);
  const cTotal = findCol([(c) => c.includes('tong khv') || c.includes('tong cong') || c === 'tong' || c.includes('tong so')]);

  if (cName < 0) throw new Error('Không tìm thấy cột "Tên dự án" trong file KHV. Vui lòng dùng đúng mẫu KHV chuẩn.');

  const prevByCode = new Map();
  for (const p of prevProjects || []) {
    if (p.code) prevByCode.set(cleanText(p.code), p);
  }

  const projects = [];
  const khv_rows = [];
  const investorsSet = [];
  const codeCount = new Map();
  let curInvestor = 'Chưa xác định CĐT';

  const startRow = hdrIdx + (subHdrRaw.some((x) => x.includes('dat') || x.includes('khac') || x.includes('tong')) ? 2 : 1);
  for (let i = startRow; i < aoa.length; i++) {
    const r = aoa[i];
    const name = cleanText(r[cName]);
    if (!name) continue;
    const nmNorm = normKey(name);
    if (nmNorm === 'tong' || nmNorm === 'tong so' || nmNorm === 'tong cong' || nmNorm.startsWith('tong cong ')) continue;

    const rawCode = cCode >= 0 ? cleanText(r[cCode]).replace(/\.0$/, '') : '';
    const code = /^\d{5,12}$/.test(rawCode) ? rawCode : '';
    const rowInv = cInv >= 0 ? cleanText(r[cInv]) : '';
    const vKd = cKd >= 0 ? parseNum(r[cKd]) : 0;
    const vDat = cDat >= 0 ? parseNum(r[cDat]) : 0;
    const vKhac = cKhac >= 0 ? parseNum(r[cKhac]) : 0;
    let vCur = cCur >= 0 ? parseNum(r[cCur]) : 0;
    const vTot = cTotal >= 0 ? parseNum(r[cTotal]) : 0;

    if (!vCur && (vDat || vKhac)) vCur = vDat + vKhac;
    if (!vCur && !vKd && vTot) vCur = vTot;
    const finalDat = vDat;
    const finalKhac = vKhac || Math.max(0, vCur - vDat);

    // Detect investor section header row (no code and rowInv empty, or row looks like BQLDA/UBND header with zero numbers)
    const hasNums = Math.abs(vKd) > 1e-6 || Math.abs(vCur) > 1e-6 || Math.abs(vTot) > 1e-6;
    if (!code && !rowInv && !hasNums && (nmNorm.includes('ban quan ly') || nmNorm.includes('ubnd') || nmNorm.includes('so ') || nmNorm.includes('bo ') || nmNorm.includes('cong an') || nmNorm.includes('bqlda'))) {
      curInvestor = name;
      if (!investorsSet.includes(curInvestor)) investorsSet.push(curInvestor);
      continue;
    }

    const investor = rowInv || curInvestor;
    if (!investorsSet.includes(investor)) investorsSet.push(investor);
    if (code) codeCount.set(code, (codeCount.get(code) || 0) + 1);

    const projObj = {
      row: i + 1,
      name,
      code,
      investor,
      cat: '',
      khv26: Number(vCur.toFixed(6)),
      tt26: 0,
      khv25: Number(vKd.toFixed(6)),
      tt25: 0,
      khv26_dat: Number(finalDat.toFixed(6)),
      khv26_khac: Number(finalKhac.toFixed(6)),
      tt26_dat: 0,
      tt26_khac: 0,
      note: '',
      src: {},
      unit: 'nv1',
      outsideKhv: false,
    };
    projects.push(projObj);
    khv_rows.push({
      row: i + 1,
      name,
      code,
      investor,
      src_grp: '',
      sub_cat: '',
      is_land: finalDat > 0 && finalKhac === 0,
      total: Number((vKd + vCur).toFixed(6)),
      decs: [],
    });
  }

  // Diff vs previous fiscal year
  const investorDiffs = [];
  const newProjects = [];
  const missingCodes = [];
  const duplicateCodes = [];

  for (const [code, cnt] of codeCount.entries()) {
    if (cnt > 1) {
      const matched = projects.filter((p) => p.code === code);
      duplicateCodes.push({ code, count: cnt, names: matched.map((p) => p.name) });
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
        name: p.name,
        investor: p.investor,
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

  return {
    sheetName: targetSheet,
    fiscalYear,
    projects,
    khv_rows,
    investors_order: investorsSet,
    summary: {
      projectCount: projects.length,
      investorCount: investorsSet.length,
      totalKhvCur,
      totalKhvKd,
      totalKhvAll: Number((totalKhvCur + totalKhvKd).toFixed(4)),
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
