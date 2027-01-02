import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_DOCS_DIR = path.resolve(__dirname, '..', 'public', 'docs');

const LEGAL_DOC_MANIFEST = Object.freeze([
  {
    docKey: 'nd254',
    file: 'nd254-von-dau-tu.html',
    fallbackTitle: 'NĐ 254/2025/NĐ-CP – Hồ sơ, tạm ứng, thanh toán vốn đầu tư công qua Kho bạc',
  },
  {
    docKey: 'nd347',
    file: 'nd347-tthc-kbnn.html',
    fallbackTitle: 'NĐ 347/2025/NĐ-CP – Thủ tục hành chính lĩnh vực Kho bạc Nhà nước',
  },
  {
    docKey: 'cv3545',
    file: 'cv3545-2888-ke-toan-kbnn.html',
    fallbackTitle: 'CV 3545 & 2888/KBNN-KTNN – Hạch toán kế toán Kho bạc Nhà nước',
  },
]);

const indexCache = new Map();

export function stripVietnameseTones(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'd')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function decodeHtmlEntities(str) {
  return String(str || '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&ndash;/gi, '–')
    .replace(/&mdash;/gi, '—')
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    })
    .replace(/&#(\d+);/g, (_m, dec) => {
      const code = parseInt(dec, 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    });
}

function htmlToPlainText(html) {
  return decodeHtmlEntities(
    String(html || '')
      .replace(/<!--[\s\S]*?-->/g, ' ')
      .replace(/<(script|style|nav|noscript|svg)[^>]*>[\s\S]*?<\/\1>/gi, ' ')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(p|div|li|tr|h[1-6]|section|article|blockquote|dt|dd|thead|tbody)>/gi, '\n')
      .replace(/<\/(td|th)>/gi, ' | ')
      .replace(/<[^>]+>/g, ' ')
  )
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n[ \t]+/g, '\n')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function parseDocHtml(docDef, html) {
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const docTitle = titleMatch ? htmlToPlainText(titleMatch[1]).replace(/\s+/g, ' ').trim() : docDef.fallbackTitle;

  const sectionRe = /<section\b([^>]*)>([\s\S]*?)<\/section>/gi;
  const sections = [];
  let match;
  let idx = 0;

  while ((match = sectionRe.exec(html)) !== null) {
    idx++;
    const attrs = match[1] || '';
    const inner = match[2] || '';
    const idMatch = attrs.match(/\bid\s*=\s*["']([^"']+)["']/i);
    const sectionId = idMatch ? idMatch[1] : `${docDef.docKey}_s${idx}`;
    const headingMatch = inner.match(/<h[23][^>]*>([\s\S]*?)<\/h[23]>/i);
    const heading = headingMatch ? htmlToPlainText(headingMatch[1]).replace(/\s+/g, ' ').trim() : docTitle;
    const srcMatch = inner.match(/<span[^>]*class=["'][^"']*\bsrc\b[^"']*["'][^>]*>([\s\S]*?)<\/span>/i);
    const sourceTag = srcMatch ? htmlToPlainText(srcMatch[1]).replace(/\s+/g, ' ').trim() : '';
    const text = htmlToPlainText(inner);
    if (!text) continue;
    sections.push({
      docKey: docDef.docKey,
      docTitle,
      sectionId,
      heading,
      sourceTag,
      text,
      normHeading: stripVietnameseTones(`${heading} ${sourceTag} ${docTitle}`),
      normText: stripVietnameseTones(text),
    });
  }

  if (!sections.length) {
    const mainMatch = html.match(/<main[^>]*>([\s\S]*?)<\/main>/i) || html.match(/<body[^>]*>([\s\S]*?)<\/body>/i);
    const text = htmlToPlainText(mainMatch ? mainMatch[1] : html);
    if (text) {
      sections.push({
        docKey: docDef.docKey,
        docTitle,
        sectionId: `${docDef.docKey}_full`,
        heading: docTitle,
        sourceTag: '',
        text,
        normHeading: stripVietnameseTones(docTitle),
        normText: stripVietnameseTones(text),
      });
    }
  }
  return sections;
}

export function loadLegalDocsIndex(docsDir = DEFAULT_DOCS_DIR) {
  const resolved = path.resolve(docsDir || DEFAULT_DOCS_DIR);
  if (indexCache.has(resolved)) return indexCache.get(resolved);
  const all = [];
  for (const def of LEGAL_DOC_MANIFEST) {
    const filePath = path.join(resolved, def.file);
    if (!fs.existsSync(filePath)) continue;
    const html = fs.readFileSync(filePath, 'utf8');
    all.push(...parseDocHtml(def, html));
  }
  indexCache.set(resolved, all);
  return all;
}

function buildExcerpt(text, tokens, maxChars) {
  const clean = String(text || '').trim();
  if (clean.length <= maxChars) return clean;

  // Locate earliest token occurrence in tone-stripped line-by-line scan
  const lines = clean.split('\n');
  let bestLineIdx = 0;
  let bestLineScore = -1;
  for (let i = 0; i < lines.length; i++) {
    const nl = stripVietnameseTones(lines[i]);
    let s = 0;
    for (const tk of tokens) {
      if (nl.includes(tk)) s++;
    }
    if (s > bestLineScore) {
      bestLineScore = s;
      bestLineIdx = i;
    }
  }

  let start = 0;
  for (let i = 0; i < Math.max(0, bestLineIdx - 2); i++) {
    start += lines[i].length + 1;
  }
  if (start + maxChars > clean.length) {
    start = Math.max(0, clean.length - maxChars);
  }
  let slice = clean.slice(start, start + maxChars);
  if (start > 0) {
    const nlPos = slice.indexOf('\n');
    if (nlPos > 0 && nlPos < 160) slice = slice.slice(nlPos + 1);
    slice = `...${slice}`;
  }
  if (start + maxChars < clean.length) {
    const lastNl = slice.lastIndexOf('\n');
    if (lastNl > maxChars * 0.65) slice = slice.slice(0, lastNl);
    slice = `${slice.slice(0, Math.max(0, maxChars - 3)).trimEnd()}...`;
  }
  return slice.slice(0, maxChars);
}

export function searchLegalDocs(query, opts = {}) {
  const rawQuery = String(query || '').trim();
  const docFilter = ['nd254', 'nd347', 'cv3545'].includes(String(opts.doc || '').toLowerCase())
    ? String(opts.doc).toLowerCase()
    : 'all';
  const limit = Math.max(1, Math.min(8, Number(opts.limit) || 4));
  const maxChars = Math.max(200, Math.min(3000, Number(opts.maxChars) || 1800));
  const normQuery = stripVietnameseTones(rawQuery);

  if (!normQuery) {
    return { query: rawQuery, docFilter, totalMatches: 0, matches: [] };
  }

  const tokens = Array.from(
    new Set(
      normQuery
        .split(/[^a-z0-9_]+/)
        .filter((t) => t.length >= 2 || /^\d+$/.test(t))
    )
  );
  if (!tokens.length) {
    return { query: rawQuery, docFilter, totalMatches: 0, matches: [] };
  }

  const sections = loadLegalDocsIndex(opts.docsDir);
  const scored = [];

  for (const sec of sections) {
    if (docFilter !== 'all' && sec.docKey !== docFilter) continue;
    let score = 0;
    let matchedTokens = 0;

    if (normQuery.length >= 4 && sec.normHeading.includes(normQuery)) score += 18;
    if (normQuery.length >= 4 && sec.normText.includes(normQuery)) score += 10;

    for (const tk of tokens) {
      let hit = false;
      if (sec.normHeading.includes(tk)) {
        score += 6;
        hit = true;
      }
      const textHits = sec.normText.split(tk).length - 1;
      if (textHits > 0) {
        score += Math.min(5, textHits) * 2;
        hit = true;
      }
      if (hit) matchedTokens++;
    }

    if (score > 0 && (matchedTokens >= Math.min(2, tokens.length) || score >= 10)) {
      scored.push({
        docKey: sec.docKey,
        docTitle: sec.docTitle,
        heading: sec.heading,
        sourceTag: sec.sourceTag,
        excerpt: buildExcerpt(sec.text, tokens, maxChars),
        score,
      });
    }
  }

  scored.sort((a, b) => b.score - a.score);
  return {
    query: rawQuery,
    docFilter,
    totalMatches: scored.length,
    matches: scored.slice(0, limit),
  };
}
