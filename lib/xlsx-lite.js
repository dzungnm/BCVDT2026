import zlib from 'node:zlib';

// Minimal CRC32 table for ZIP generation
const CRC_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  CRC_TABLE[i] = c >>> 0;
}
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

// Pure-Node ZIP reader (handles stored=0 and deflate=8 entries)
export function unzipEntries(buf) {
  const entries = new Map();
  // Find End of Central Directory (EOCD) signature 0x06054b50
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('File không đúng định dạng .xlsx (ZIP).');
  const cdCount = buf.readUInt16LE(eocd + 10);
  let pos = buf.readUInt32LE(eocd + 16);

  for (let i = 0; i < cdCount; i++) {
    if (pos + 46 > buf.length || buf.readUInt32LE(pos) !== 0x02014b50) break;
    const method = buf.readUInt16LE(pos + 10);
    const compSize = buf.readUInt32LE(pos + 20);
    const nameLen = buf.readUInt16LE(pos + 28);
    const extraLen = buf.readUInt16LE(pos + 30);
    const commentLen = buf.readUInt16LE(pos + 32);
    const localOffset = buf.readUInt32LE(pos + 42);
    const name = buf.subarray(pos + 46, pos + 46 + nameLen).toString('utf8');
    pos += 46 + nameLen + extraLen + commentLen;

    const lNameLen = buf.readUInt16LE(localOffset + 26);
    const lExtraLen = buf.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + lNameLen + lExtraLen;
    const comp = buf.subarray(dataStart, dataStart + compSize);
    let raw;
    if (method === 0) raw = comp;
    else if (method === 8) raw = zlib.inflateRawSync(comp);
    else continue;
    entries.set(name, raw);
  }
  return entries;
}

// Pure-Node ZIP writer
export function zipEntries(files) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const { name, content } of files) {
    const nameBuf = Buffer.from(name, 'utf8');
    const dataBuf = Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8');
    const compBuf = zlib.deflateRawSync(dataBuf);
    const crc = crc32(dataBuf);

    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4);
    lh.writeUInt16LE(0, 6);
    lh.writeUInt16LE(8, 8);
    lh.writeUInt16LE(0, 10);
    lh.writeUInt16LE(0, 12);
    lh.writeUInt32LE(crc, 14);
    lh.writeUInt32LE(compBuf.length, 18);
    lh.writeUInt32LE(dataBuf.length, 22);
    lh.writeUInt16LE(nameBuf.length, 26);
    lh.writeUInt16LE(0, 28);
    localParts.push(lh, nameBuf, compBuf);

    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0);
    ch.writeUInt16LE(20, 4);
    ch.writeUInt16LE(20, 6);
    ch.writeUInt16LE(0, 8);
    ch.writeUInt16LE(8, 10);
    ch.writeUInt16LE(0, 12);
    ch.writeUInt16LE(0, 14);
    ch.writeUInt32LE(crc, 16);
    ch.writeUInt32LE(compBuf.length, 20);
    ch.writeUInt32LE(dataBuf.length, 24);
    ch.writeUInt16LE(nameBuf.length, 28);
    ch.writeUInt16LE(0, 30);
    ch.writeUInt16LE(0, 32);
    ch.writeUInt16LE(0, 34);
    ch.writeUInt16LE(0, 36);
    ch.writeUInt32LE(0, 38);
    ch.writeUInt32LE(offset, 42);
    centralParts.push(ch, nameBuf);

    offset += lh.length + nameBuf.length + compBuf.length;
  }

  const cdBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, cdBuf, eocd]);
}

function unescapeXml(s) {
  return s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&amp;/g, '&');
}

function escapeXml(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function colLettersToIdx(col) {
  let n = 0;
  for (let i = 0; i < col.length; i++) n = n * 26 + (col.charCodeAt(i) - 64);
  return n - 1;
}

function idxToColLetters(idx) {
  let s = '';
  let n = idx + 1;
  while (n > 0) {
    const rem = (n - 1) % 26;
    s = String.fromCharCode(65 + rem) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

// Read XLSX workbook into { sheetNames, sheets: { [name]: Array<Array<{v, bold}>> } }
export function readXlsxWorkbook(buffer) {
  const entries = unzipEntries(buffer);
  const sst = [];
  if (entries.has('xl/sharedStrings.xml')) {
    const xml = entries.get('xl/sharedStrings.xml').toString('utf8');
    const siMatches = xml.matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g);
    for (const m of siMatches) {
      let txt = '';
      for (const t of m[1].matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)) txt += unescapeXml(t[1]);
      sst.push(txt);
    }
  }

  // Bold font detection (ignoring <b val="0"/> and <b val="false"/>)
  const boldXfs = new Set();
  if (entries.has('xl/styles.xml')) {
    const sxml = entries.get('xl/styles.xml').toString('utf8');
    const fontsBlock = sxml.match(/<fonts\b[^>]*>([\s\S]*?)<\/fonts>/)?.[1] || '';
    const boldFonts = new Set();
    let fi = 0;
    for (const fm of fontsBlock.matchAll(/<font\b[^>]*>([\s\S]*?)<\/font>/g)) {
      const bMatch = fm[1].match(/<b(?:\s+val="([^"]*)")?\s*\/?>/);
      if (bMatch && (!bMatch[1] || !['0', 'false'].includes(bMatch[1].toLowerCase()))) {
        boldFonts.add(fi);
      }
      fi++;
    }
    const xfsBlock = sxml.match(/<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/)?.[1] || '';
    let xi = 0;
    for (const xm of xfsBlock.matchAll(/<xf\b([^>]*?)\/?>/g)) {
      const fid = xm[1].match(/fontId="(\d+)"/)?.[1];
      if (fid !== undefined && boldFonts.has(Number(fid))) boldXfs.add(xi);
      xi++;
    }
  }

  // Resolve sheet targets
  const wbXml = entries.get('xl/workbook.xml')?.toString('utf8') || '';
  const relsXml = entries.get('xl/_rels/workbook.xml.rels')?.toString('utf8') || '';
  const relMap = new Map();
  for (const rm of relsXml.matchAll(/<Relationship\b[^>]*Id="([^"]+)"[^>]*Target="([^"]+)"/g)) {
    relMap.set(rm[1], rm[2]);
  }
  for (const rm of relsXml.matchAll(/<Relationship\b[^>]*Target="([^"]+)"[^>]*Id="([^"]+)"/g)) {
    relMap.set(rm[2], rm[1]);
  }

  const sheetDefs = [];
  for (const sm of wbXml.matchAll(/<sheet\b([^>]*?)\/?>/g)) {
    const name = unescapeXml(sm[1].match(/name="([^"]+)"/)?.[1] || 'Sheet1');
    const rid = sm[1].match(/r:id="([^"]+)"/)?.[1];
    let target = (relMap.get(rid) || '').replace(/^\/+/, '');
    if (target && !target.startsWith('xl/')) target = 'xl/' + target;
    if (entries.has(target)) sheetDefs.push({ name, target });
  }

  const sheets = {};
  const sheetNames = [];
  for (const { name, target } of sheetDefs) {
    sheetNames.push(name);
    const xml = entries.get(target).toString('utf8');
    const parsedRows = [];
    let maxCol = 0;
    let maxRow = 0;
    for (const rm of xml.matchAll(/<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g)) {
      const rno = Number(rm[1].match(/r="(\d+)"/)?.[1] || parsedRows.length + 1);
      if (rno > maxRow) maxRow = rno;
      if (rm[2] === undefined) continue;
      const cells = new Map();
      for (const cm of rm[2].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const attrs = cm[1];
        const inner = cm[2] || '';
        const ref = attrs.match(/r="([A-Z]+)\d+"/)?.[1];
        if (!ref) continue;
        const ci = colLettersToIdx(ref);
        if (ci > maxCol) maxCol = ci;
        const type = attrs.match(/t="([^"]+)"/)?.[1] || '';
        const styleIdx = Number(attrs.match(/s="(\d+)"/)?.[1] ?? -1);
        let val = '';
        if (type === 's') {
          const v = inner.match(/<v>(\d+)<\/v>/)?.[1];
          val = v !== undefined ? (sst[Number(v)] ?? '') : '';
        } else if (type === 'inlineStr') {
          for (const tm of inner.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)) val += unescapeXml(tm[1]);
        } else {
          const v = inner.match(/<v>([\s\S]*?)<\/v>/)?.[1];
          if (v !== undefined) {
            const raw = unescapeXml(v).trim();
            const isNumericType = type === '' || type === 'n';
            if (isNumericType && raw !== '' && /^-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?$/.test(raw)) {
              const isLongInt = /^-?\d+$/.test(raw) && raw.replace('-', '').length > 15;
              const num = Number(raw);
              val = (!isLongInt && Number.isFinite(num)) ? num : raw;
            } else {
              val = raw;
            }
          }
        }
        cells.set(ci, { v: val, bold: boldXfs.has(styleIdx) });
      }
      parsedRows.push({ rno, cells });
    }
    const dense = Array.from({ length: maxRow }, () =>
      Array.from({ length: maxCol + 1 }, () => ({ v: '', bold: false }))
    );
    for (const { rno, cells } of parsedRows) {
      const rowArr = dense[rno - 1];
      if (!rowArr) continue;
      for (const [ci, obj] of cells.entries()) rowArr[ci] = obj;
    }
    sheets[name] = dense;
  }

  return { sheetNames, sheets };
}

// Write rich multi-sheet XLSX Buffer compatible with Microsoft Excel 2016+
// Backward-compatible with { name, rows, moneyCols } and supports:
// merges: [{s:{r,c},e:{r,c}}], colWidths: number[], pctCols: number[], centerCols: number[],
// headerRows: number[], totalRows: number[], groupRows: number[], titleRows: number[],
// subtitleRows: number[], unitRows: number[], freezeRow: number, landscape: boolean
export function writeXlsxWorkbook(sheetList) {
  const files = [];
  const wbSheetsXml = [];
  const wbRelsXml = [];
  const ctOverrides = [];

  // Shared rich styles.xml (Times New Roman, borders, fills, number/pct formats, alignments)
  // Style IDs:
  // 0: default body left wrap
  // 1: table body left + border + wrap
  // 2: money #,##0 + border + right
  // 3: money #,##0.0 + border + right
  // 4: pct 0.00% + border + right
  // 5: center + border + wrap
  // 6: header bold center + slate fill + border + wrap
  // 7: total bold left + teal fill + border + wrap
  // 8: total money #,##0.0 + teal fill + border + right
  // 9: total pct 0.00% + teal fill + border + right
  // 10: total center + teal fill + border
  // 11: group bold left + gray fill + border + wrap
  // 12: group money #,##0.0 + gray fill + border + right
  // 13: group pct 0.00% + gray fill + border + right
  // 14: group center + gray fill + border
  // 15: title bold 13pt center
  // 16: subtitle italic 11pt center
  // 17: unit italic 11pt right
  // 18: org header bold 11pt left
  const stylesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <numFmts count="3">
    <numFmt numFmtId="164" formatCode="#,##0"/>
    <numFmt numFmtId="165" formatCode="#,##0.0"/>
    <numFmt numFmtId="166" formatCode="0.00%"/>
  </numFmts>
  <fonts count="5">
    <font><sz val="11"/><name val="Times New Roman"/></font>
    <font><b/><sz val="11"/><name val="Times New Roman"/></font>
    <font><b/><sz val="13"/><name val="Times New Roman"/></font>
    <font><i/><sz val="11"/><name val="Times New Roman"/></font>
    <font><b/><sz val="11"/><color rgb="FF0F766E"/><name val="Times New Roman"/></font>
  </fonts>
  <fills count="5">
    <fill><patternFill patternType="none"/></fill>
    <fill><patternFill patternType="gray125"/></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFE2E8F0"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFCCFBF1"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFF1F5F9"/></patternFill></fill>
  </fills>
  <borders count="2">
    <border><left/><right/><top/><bottom/><diagonal/></border>
    <border>
      <left style="thin"><color rgb="FF64748B"/></left>
      <right style="thin"><color rgb="FF64748B"/></right>
      <top style="thin"><color rgb="FF64748B"/></top>
      <bottom style="thin"><color rgb="FF64748B"/></bottom>
      <diagonal/>
    </border>
  </borders>
  <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
  <cellXfs count="19">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center" wrapText="1"/></xf>
    <xf numFmtId="164" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="165" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="166" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="4" fillId="3" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center" wrapText="1"/></xf>
    <xf numFmtId="165" fontId="4" fillId="3" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="166" fontId="4" fillId="3" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="0" fontId="4" fillId="3" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="0" fontId="1" fillId="4" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center" wrapText="1"/></xf>
    <xf numFmtId="165" fontId="1" fillId="4" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="166" fontId="1" fillId="4" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="0" fontId="1" fillId="4" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="3" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="0" fontId="3" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>
  </cellXfs>
</styleSheet>`;

  sheetList.forEach((sh, idx) => {
    const {
      name, rows = [], moneyCols = [], pctCols = [], centerCols = [],
      headerRows = [0], totalRows = [], groupRows = [], titleRows = [],
      subtitleRows = [], unitRows = [], orgRows = [], merges = [], colWidths = [],
      freezeRow = 0, landscape = false, intMoney = true, tableStartRow = 0,
    } = sh;
    const sIdx = idx + 1;
    const safeName = escapeXml(String(name || `Sheet${sIdx}`).replace(/[\\/?*\[\]:]/g, '_').slice(0, 31));
    wbSheetsXml.push(`<sheet name="${safeName}" sheetId="${sIdx}" r:id="rId${sIdx}"/>`);
    wbRelsXml.push(`<Relationship Id="rId${sIdx}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${sIdx}.xml"/>`);
    ctOverrides.push(`<Override PartName="/xl/worksheets/sheet${sIdx}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`);

    const moneySet = new Set(moneyCols);
    const pctSet = new Set(pctCols);
    const centerSet = new Set(centerCols);
    const hdrSet = new Set(headerRows);
    const totSet = new Set(totalRows);
    const grpSet = new Set(groupRows);
    const ttlSet = new Set(titleRows);
    const subSet = new Set(subtitleRows);
    const unitSet = new Set(unitRows);
    const orgSet = new Set(orgRows);

    const rowXmls = [];
    for (let r = 0; r < rows.length; r++) {
      const row = rows[r] || [];
      const isHdr = hdrSet.has(r);
      const isTot = totSet.has(r);
      const isGrp = grpSet.has(r);
      const isTtl = ttlSet.has(r);
      const isSub = subSet.has(r);
      const isUnit = unitSet.has(r);
      const isOrg = orgSet.has(r);
      const inTable = r >= tableStartRow;
      const maxC = isHdr ? Math.max(row.length, colWidths.length || row.length) : row.length;
      const cellsXml = [];

      for (let c = 0; c < maxC; c++) {
        const ref = `${idxToColLetters(c)}${r + 1}`;
        const raw = row[c];
        let s = 0;
        if (isTot) s = moneySet.has(c) ? 8 : pctSet.has(c) ? 9 : centerSet.has(c) ? 10 : 7;
        else if (isGrp) s = moneySet.has(c) ? 12 : pctSet.has(c) ? 13 : centerSet.has(c) ? 14 : 11;
        else if (isHdr) s = 6;
        else if (isTtl) s = 15;
        else if (isSub) s = 16;
        else if (isUnit) s = 17;
        else if (isOrg) s = 18;
        else if (inTable) s = moneySet.has(c) ? (intMoney ? 2 : 3) : pctSet.has(c) ? 4 : centerSet.has(c) ? 5 : 1;

        if (isTtl && !inTable) s = 15;
        if (raw === '' || raw === null || raw === undefined) {
          if (isHdr || isTot || isGrp) cellsXml.push(`<c r="${ref}" s="${s}"/>`);
          continue;
        }
        if (typeof raw === 'number' && Number.isFinite(raw)) {
          cellsXml.push(`<c r="${ref}" s="${s}"><v>${raw}</v></c>`);
        } else {
          cellsXml.push(`<c r="${ref}" t="inlineStr" s="${s}"><is><t xml:space="preserve">${escapeXml(raw)}</t></is></c>`);
        }
      }
      const htAttr = isTtl && !inTable ? ' ht="24" customHeight="1"' : isHdr ? ' ht="22" customHeight="1"' : '';
      rowXmls.push(`<row r="${r + 1}"${htAttr}>${cellsXml.join('')}</row>`);
    }

    const sheetViewsXml = freezeRow > 0
      ? `<sheetViews><sheetView workbookViewId="0"><pane ySplit="${freezeRow}" topLeftCell="A${freezeRow + 1}" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>`
      : '';
    const colsXml = colWidths.length
      ? `<cols>${colWidths.map((w, ci) => `<col min="${ci + 1}" max="${ci + 1}" width="${w}" customWidth="1"/>`).join('')}</cols>`
      : '';
    const mergeXml = merges.length
      ? `<mergeCells count="${merges.length}">${merges.map((m) => {
          const r1 = m.s ? m.s.r : m.r1, c1 = m.s ? m.s.c : m.c1;
          const r2 = m.e ? m.e.r : m.r2, c2 = m.e ? m.e.c : m.c2;
          return `<mergeCell ref="${idxToColLetters(c1)}${r1 + 1}:${idxToColLetters(c2)}${r2 + 1}"/>`;
        }).join('')}</mergeCells>`
      : '';
    const pageXml = landscape
      ? `<pageSetup paperSize="9" orientation="landscape" fitToWidth="1" fitToHeight="0"/>`
      : '';

    const wsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${sheetViewsXml}${colsXml}<sheetData>${rowXmls.join('')}</sheetData>${mergeXml}${pageXml}</worksheet>`;
    files.push({ name: `xl/worksheets/sheet${sIdx}.xml`, content: wsXml });
  });

  const styleRelId = `rId${sheetList.length + 1}`;
  wbRelsXml.push(`<Relationship Id="${styleRelId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>`);

  files.push(
    {
      name: '[Content_Types].xml',
      content: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
  ${ctOverrides.join('')}
</Types>`,
    },
    {
      name: '_rels/.rels',
      content: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`,
    },
    {
      name: 'xl/workbook.xml',
      content: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets>${wbSheetsXml.join('')}</sheets>
</workbook>`,
    },
    {
      name: 'xl/_rels/workbook.xml.rels',
      content: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${wbRelsXml.join('')}</Relationships>`,
    },
    { name: 'xl/styles.xml', content: stylesXml }
  );

  return zipEntries(files);
}
