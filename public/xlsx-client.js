// Pure-browser, zero-dependency native OpenXML (.xlsx) multi-sheet generator
// Compatible with Microsoft Office 2016+, Excel 365, LibreOffice Calc & Google Sheets.
const __XLSX_CRC = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  __XLSX_CRC[i] = c >>> 0;
}

function __xlsxCrc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = __XLSX_CRC[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function __xlsxXmlEsc(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function __xlsxColLetters(idx) {
  let s = '';
  let n = idx + 1;
  while (n > 0) {
    const rem = (n - 1) % 26;
    s = String.fromCharCode(65 + rem) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

function __xlsxZipStore(entries) {
  const enc = new TextEncoder();
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBytes = enc.encode(entry.name);
    const dataBytes = enc.encode(entry.content);
    const crc = __xlsxCrc32(dataBytes);

    const lh = new Uint8Array(30);
    const lhv = new DataView(lh.buffer);
    lhv.setUint32(0, 0x04034b50, true);
    lhv.setUint16(4, 20, true);
    lhv.setUint16(6, 0x0800, true); // UTF-8 flag
    lhv.setUint16(8, 0, true); // STORE (no compression needed, universally supported)
    lhv.setUint16(10, 0, true);
    lhv.setUint16(12, 0, true);
    lhv.setUint32(14, crc, true);
    lhv.setUint32(18, dataBytes.length, true);
    lhv.setUint32(22, dataBytes.length, true);
    lhv.setUint16(26, nameBytes.length, true);
    lhv.setUint16(28, 0, true);
    localParts.push(lh, nameBytes, dataBytes);

    const ch = new Uint8Array(46);
    const chv = new DataView(ch.buffer);
    chv.setUint32(0, 0x02014b50, true);
    chv.setUint16(4, 20, true);
    chv.setUint16(6, 20, true);
    chv.setUint16(8, 0x0800, true);
    chv.setUint16(10, 0, true);
    chv.setUint16(12, 0, true);
    chv.setUint16(14, 0, true);
    chv.setUint32(16, crc, true);
    chv.setUint32(20, dataBytes.length, true);
    chv.setUint32(24, dataBytes.length, true);
    chv.setUint16(28, nameBytes.length, true);
    chv.setUint16(30, 0, true);
    chv.setUint16(32, 0, true);
    chv.setUint16(34, 0, true);
    chv.setUint16(36, 0, true);
    chv.setUint32(38, 0, true);
    chv.setUint32(42, offset, true);
    centralParts.push(ch, nameBytes);

    offset += lh.length + nameBytes.length + dataBytes.length;
  }

  let cdLen = 0;
  for (const p of centralParts) cdLen += p.length;
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, cdLen, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);

  const total = offset + cdLen + eocd.length;
  const out = new Uint8Array(total);
  let pos = 0;
  for (const arr of [...localParts, ...centralParts, eocd]) {
    out.set(arr, pos);
    pos += arr.length;
  }
  return out;
}

export function buildNativeXlsxBytes(sheetList) {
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

  const files = [];
  const wbSheetsXml = [];
  const wbRelsXml = [];
  const ctOverrides = [];

  sheetList.forEach((sh, idx) => {
    const {
      name, rows = [], moneyCols = [], pctCols = [], centerCols = [],
      headerRows = [0], totalRows = [], groupRows = [], titleRows = [],
      subtitleRows = [], unitRows = [], orgRows = [], merges = [], colWidths = [],
      freezeRow = 0, landscape = true, intMoney = false, tableStartRow = 0,
    } = sh;
    const sIdx = idx + 1;
    const safeName = __xlsxXmlEsc(String(name || `Sheet${sIdx}`).replace(/[\\/?*\[\]:]/g, '_').slice(0, 31));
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
        const ref = `${__xlsxColLetters(c)}${r + 1}`;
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

        if (raw === '' || raw === null || raw === undefined) {
          if (isHdr || isTot || isGrp) cellsXml.push(`<c r="${ref}" s="${s}"/>`);
          continue;
        }
        if (typeof raw === 'number' && Number.isFinite(raw)) {
          cellsXml.push(`<c r="${ref}" s="${s}"><v>${raw}</v></c>`);
        } else {
          cellsXml.push(`<c r="${ref}" t="inlineStr" s="${s}"><is><t xml:space="preserve">${__xlsxXmlEsc(raw)}</t></is></c>`);
        }
      }
      const htAttr = isTtl ? ' ht="24" customHeight="1"' : isHdr ? ' ht="24" customHeight="1"' : '';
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
          return `<mergeCell ref="${__xlsxColLetters(c1)}${r1 + 1}:${__xlsxColLetters(c2)}${r2 + 1}"/>`;
        }).join('')}</mergeCells>`
      : '';
    const pageXml = landscape
      ? `<pageSetup paperSize="9" orientation="landscape" fitToWidth="1" fitToHeight="0"/>`
      : '';

    files.push({
      name: `xl/worksheets/sheet${sIdx}.xml`,
      content: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${sheetViewsXml}${colsXml}<sheetData>${rowXmls.join('')}</sheetData>${mergeXml}${pageXml}</worksheet>`,
    });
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

  return __xlsxZipStore(files);
}

export function exportNativeXlsx(sheetList, filename) {
  const bytes = buildNativeXlsxBytes(sheetList);
  const blob = new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = String(filename || 'BCVDT_Export.xlsx').replace(/\.xls$/i, '.xlsx');
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
