import { copyFileSync, existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { execSync } from 'node:child_process';

function nowStamp(date = new Date()) {
  const yyyy = date.getFullYear();
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const dd = String(date.getDate()).padStart(2, '0');
  const hh = String(date.getHours()).padStart(2, '0');
  const min = String(date.getMinutes()).padStart(2, '0');
  const ss = String(date.getSeconds()).padStart(2, '0');
  return `${yyyy}${mm}${dd}-${hh}${min}${ss}`;
}

const dbName = process.env.SCS_D1_DB_NAME || 'scs-db';
const shadowDir = process.env.SCS_SHADOW_DIR || 'C:/websites/SCS';
const exportTarget = (process.env.SCS_D1_EXPORT_TARGET || 'remote').toLowerCase();
const includeRemote = exportTarget !== 'local';

if (!existsSync(shadowDir)) {
  mkdirSync(shadowDir, { recursive: true });
}

const stamped = join(shadowDir, `${dbName}-shadow-${nowStamp()}.sql`);
const latest = join(shadowDir, `${dbName}-shadow-latest.sql`);

const args = ['wrangler', 'd1', 'export', dbName];
if (includeRemote) args.push('--remote');
args.push('--output', stamped);
const command = `npx ${args.map(a => `"${String(a).replace(/"/g, '\\"')}"`).join(' ')}`;

console.log(`Exporting D1 database '${dbName}' to ${stamped}...`);
execSync(command, {
  stdio: 'inherit',
  shell: true,
  cwd: process.cwd(),
  env: process.env,
});

copyFileSync(stamped, latest);
console.log(`Shadow copy updated at ${latest}`);
