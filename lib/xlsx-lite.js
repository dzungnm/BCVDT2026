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
          val = v !== undefined ? unescapeXml(v) : '';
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

// Write multi-sheet XLSX Buffer with optional #,##0 money formatting
export function writeXlsxWorkbook(sheetList) {
  const files = [];
  const wbSheetsXml = [];
  const wbRelsXml = [];
  const ctOverrides = [];

  const stylesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <fonts count="2">
    <font><sz val="11"/><name val="Calibri"/></font>
    <font><b/><sz val="11"/><name val="Calibri"/></font>
  </fonts>
  <fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>
  <borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>
  <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
  <cellXfs count="3">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
    <xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>
    <xf numFmtId="3" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
  </cellXfs>
</styleSheet>`;

  sheetList.forEach(({ name, rows, moneyCols = [] }, idx) => {
    const sIdx = idx + 1;
    const safeName = escapeXml(String(name || `Sheet${sIdx}`).replace(/[\\/?*\[\]:]/g, '_').slice(0, 31));
    wbSheetsXml.push(`<sheet name="${safeName}" sheetId="${sIdx}" r:id="rId${sIdx}"/>`);
    wbRelsXml.push(`<Relationship Id="rId${sIdx}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${sIdx}.xml"/>`);
    ctOverrides.push(`<Override PartName="/xl/worksheets/sheet${sIdx}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`);

    const moneySet = new Set(moneyCols);
    const rowXmls = [];
    for (let r = 0; r < rows.length; r++) {
      const row = rows[r] || [];
      const cellsXml = [];
      for (let c = 0; c < row.length; c++) {
        const ref = `${idxToColLetters(c)}${r + 1}`;
        const raw = row[c];
        if (raw === '' || raw === null || raw === undefined) continue;
        if (typeof raw === 'number' && Number.isFinite(raw)) {
          const sAttr = moneySet.has(c) && r >= 1 ? ' s="2"' : '';
          cellsXml.push(`<c r="${ref}"${sAttr}><v>${raw}</v></c>`);
        } else {
          const sAttr = r === 0 ? ' s="1"' : '';
          cellsXml.push(`<c r="${ref}" t="inlineStr"${sAttr}><is><t>${escapeXml(raw)}</t></is></c>`);
        }
      }
      rowXmls.push(`<row r="${r + 1}">${cellsXml.join('')}</row>`);
    }
    const wsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${rowXmls.join('')}</sheetData></worksheet>`;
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
