import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  UNIT_LABELS,
  KBNN_UNIT_MAP,
  mapKbnnToUnit,
  normalizeUnitCode,
  detectUnit,
  processTabmisFiles,
} from '../lib/processors.js';

function makeTsvFile(name, rows) {
  const hdr = 'Ngân quỹ Hiện tại ( VND ): Tài khoản\tD.toán\tCam kết chi\tThực tế\tSố dư DT\t';
  const body = rows.map((r) => `${r.acct}\t${r.dt || 0}\t${r.ckc || 0}\t${r.tt || 0}\t${r.du || 0}\t`).join('\n');
  return { originalname: name, buffer: Buffer.from(`${hdr}\n${body}\n`, 'utf8') };
}

test('UNIT_LABELS, KBNN_UNIT_MAP, normalizeUnitCode, and detectUnit cover all 11 disbursement units including nv3, nv4, gd8 (2275)', () => {
  assert.equal(UNIT_LABELS.nv1, 'NV 1');
  assert.equal(UNIT_LABELS.nv3, 'NV 3');
  assert.equal(UNIT_LABELS.nv4, 'NV 4');
  assert.equal(UNIT_LABELS.gd3, 'PGD 3');
  assert.equal(UNIT_LABELS.gd8, 'PGD 8');
  assert.equal(KBNN_UNIT_MAP['2261'], 'nv1');
  assert.equal(KBNN_UNIT_MAP['2267'], 'gd1');
  assert.equal(KBNN_UNIT_MAP['2266'], 'gd2');
  assert.equal(KBNN_UNIT_MAP['2264'], 'gd3');
  assert.equal(KBNN_UNIT_MAP['2271'], 'gd4');
  assert.equal(KBNN_UNIT_MAP['2272'], 'gd5');
  assert.equal(KBNN_UNIT_MAP['2273'], 'gd6');
  assert.equal(KBNN_UNIT_MAP['2274'], 'gd7');
  assert.equal(KBNN_UNIT_MAP['2275'], 'gd8');
  assert.equal(mapKbnnToUnit('2272'), 'gd5');
  assert.equal(mapKbnnToUnit('2275'), 'gd8');
  assert.equal(mapKbnnToUnit('9999'), 'unknown');
  assert.equal(normalizeUnitCode('PGD 8'), 'gd8');
  assert.equal(normalizeUnitCode('2275'), 'gd8');
  assert.equal(normalizeUnitCode('NV 3'), 'nv3');
  assert.equal(normalizeUnitCode('nv4'), 'nv4');
  assert.equal(detectUnit([], 'nv3.xlsx'), 'nv3');
  assert.equal(detectUnit([], 'nv4_96.xlsx'), 'nv4');
  assert.equal(detectUnit([], 'gd8.xlsx'), 'gd8');
});

test('processTabmisFiles normalizes signed 1813/1713/8211 without double counting prior balance', () => {
  const files = [
    makeTsvFile('1813.tsv', [{ acct: '01.1813.9251.2.7949711.19.599.292.00000.2261.44.000', tt: -41951209512, du: 41951209512 }]),
    makeTsvFile('1713.tsv', [{ acct: '01.1713.9251.2.7949711.19.599.292.00000.2261.44.000', tt: 25142387553, du: -25142387553 }]),
    makeTsvFile('8211.tsv', [{ acct: '01.8211.9301.2.7949711.19.599.292.00000.2261.44.000', tt: 32819821959, du: -32819821959 }]),
  ];
  const res = processTabmisFiles(files);
  const p = res.byProject['7949711'];
  assert.ok(p);
  assert.equal(p.vnd.a1813, -41951209512);
  assert.equal(p.vnd.a1713, 25142387553);
  assert.equal(p.vnd.a8211, 32819821959);
  assert.equal(p.vnd.newAdvDom, -16808821959);
  assert.equal(p.vnd.totalDom, 16011000000);
  assert.equal(p.vnd.totalTt, 16011000000);
  assert.equal(p.totalDom, 16011);
  assert.equal(p.tt, 16011);
});

test('processTabmisFiles handles 1466/1416/8956 ODA accounts and exact GDN 9.5 parity', () => {
  const files = [
    makeTsvFile('1466.tsv', [{ acct: '01.1466.9301.2.7376841.19.599.311.00000.2261.53.000', tt: -50822687024 }]),
    makeTsvFile('1416.tsv', [
      { acct: '01.1416.9301.2.7376841.19.599.311.00000.2261.53.000', tt: 50822687024 },
      { acct: '01.1416.9301.2.7975392.19.599.311.00000.2271.53.000', tt: 100810036197 },
    ]),
    makeTsvFile('8956.tsv', [{ acct: '01.8956.9301.2.7975392.19.599.311.00000.2271.53.000', tt: 10417490834 }]),
  ];
  const res = processTabmisFiles(files);
  assert.equal(res.odaByProject['nv1|7376841|53'].vnd.totalOda, 0);
  assert.equal(res.odaByProject['gd4|7975392|53'].vnd.a1416, 100810036197);
  assert.equal(res.odaByProject['gd4|7975392|53'].vnd.a8956, 10417490834);
  assert.equal(res.odaByProject['gd4|7975392|53'].vnd.totalOda, 111227527031);
});

test('processTabmisFiles keeps CKC separate from totalTt and splits cap=2 vs cap=4 under 2261', () => {
  const files = [
    makeTsvFile('1713.tsv', [
      { acct: '01.1713.9251.2.7910351.19.599.292.00000.2271.42.000', ckc: 739938104, tt: 0 },
      { acct: '01.1713.9251.2.7928155.19.599.292.00000.2271.42.000', ckc: 5730000000, tt: 0 },
      { acct: '01.1713.9251.2.8000001.19.599.292.00000.2261.42.000', tt: 100000000 },
      { acct: '01.1713.9251.4.8000001.19.599.292.00000.2261.42.000', tt: 25000000 },
    ]),
  ];
  const res = processTabmisFiles(files);
  assert.equal(res.ckcTotalVnd, 6469938104);
  assert.equal(res.byUnitProject['gd4|7910351'].vnd.ckc, 739938104);
  assert.equal(res.byUnitProject['gd4|7910351'].vnd.totalTt, 0);
  assert.equal(res.byUnitProject['nv1|8000001'].byCap['2'].a1713, 100000000);
  assert.equal(res.byUnitProject['nv1|8000001'].byCap['4'].a1713, 25000000);
});

test('processTabmisFiles maps real Drive TSV files cleanly with 0 unmapped non-zero rows', { skip: !fs.existsSync('/home/antigravity/.gemini/jetski/brain/v1/default/jetski_remote_agents_3p_devbox/4d1cdd28-57a2-48bc-a02b-97d1e359f2a4/scratch/tabmis/1713.tsv') }, () => {
  const dir = '/home/antigravity/.gemini/jetski/brain/v1/default/jetski_remote_agents_3p_devbox/4d1cdd28-57a2-48bc-a02b-97d1e359f2a4/scratch/tabmis';
  const files = ['1813.tsv', '1713.tsv', '8211.tsv', '1466.tsv', '1416.tsv', '8956.tsv'].map((fn) => ({
    originalname: fn,
    buffer: fs.readFileSync(`${dir}/${fn}`),
  }));
  const res = processTabmisFiles(files);
  assert.equal(res.byKbnnSummary.unknown || undefined, undefined);
  assert.equal(res.byKbnnSummary['2261'].vnd.a1713, 1535993776573);
  assert.equal(res.byKbnnSummary['2261'].vnd.a1813, -973482881647);
  assert.equal(res.byKbnnSummary['2261'].vnd.a8211, 2328136772506);
  assert.equal(res.ckcTotalVnd, 6469938104);
  assert.equal(res.odaByProject['gd4|7975392|53'].vnd.totalOda, 111227527031);
  assert.equal(res.odaByProject['gd4|7975392|54'].vnd.totalOda, 12358614115);
});
