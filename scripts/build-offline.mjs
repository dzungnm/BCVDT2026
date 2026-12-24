import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildEncryptedOfflineHtml } from '../lib/offline-builder.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

const args = Object.fromEntries(
  process.argv.slice(2).map((a) => {
    const m = a.match(/^--([^=]+)=(.*)$/);
    return m ? [m[1], m[2]] : [a.replace(/^--/, ''), 'true'];
  })
);

const seedPath = args.seed || path.join(rootDir, 'data', 'seed_raw', 'bcvdt_2026_seed.json');
const password = args.password || process.env.BCVDT_OFFLINE_PASSWORD || '';
if (!password || password.length < 8) {
  console.error('Usage: node scripts/build-offline.mjs --password=<>=8 chars> [--out=/path/to/file.html] [--seed=/path/to/seed.json]');
  process.exit(1);
}
if (!fs.existsSync(seedPath)) {
  console.error('Missing seed dataset:', seedPath);
  process.exit(1);
}

const dataset = JSON.parse(fs.readFileSync(seedPath, 'utf8'));
const built = buildEncryptedOfflineHtml({ dataset, password, generatedBy: 'CLI Build' });
const outPath = args.out || path.join(rootDir, 'backup-offline', built.filename);
fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, built.html, 'utf8');
console.log(`Built AES-256-GCM encrypted Mức 2 backup: ${outPath} (${(built.sizeBytes / 1024).toFixed(1)} KB)`);
