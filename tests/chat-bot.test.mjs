import test from 'node:test';
import assert from 'node:assert/strict';
import {
  stripVietnameseTones,
  loadLegalDocsIndex,
  searchLegalDocs,
} from '../lib/legal-docs-index.js';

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
