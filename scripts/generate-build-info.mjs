import { execSync } from 'child_process';
import fs from 'fs';
import path from 'path';

function safeExec(command, fallback = '') {
  try {
    return execSync(command, { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
  } catch {
    return fallback;
  }
}

const packageJsonPath = path.join(process.cwd(), 'package.json');
const packageJson = JSON.parse(fs.readFileSync(packageJsonPath, 'utf-8'));
const version = packageJson.version || '0.0.0';
const commit = safeExec('git rev-parse --short HEAD', 'local');

const now = new Date();
const pad = (value) => String(value).padStart(2, '0');
const timestamp = [
  now.getUTCFullYear(),
  pad(now.getUTCMonth() + 1),
  pad(now.getUTCDate())
].join('') + '-' + [
  pad(now.getUTCHours()),
  pad(now.getUTCMinutes()),
  pad(now.getUTCSeconds())
].join('');

const buildDateIso = now.toISOString();
const buildDateDisplay = buildDateIso.replace('T', ' ').replace('.000Z', ' UTC').replace('Z', ' UTC');
const buildRevision = `v${version}-${timestamp}-${commit}`;

const buildInfo = {
  version,
  buildRevision,
  buildDateIso,
  buildDateDisplay,
  commit,
};

const outputPath = path.join(process.cwd(), 'dashboard', 'public', 'build-info.json');
fs.mkdirSync(path.dirname(outputPath), { recursive: true });
fs.writeFileSync(outputPath, JSON.stringify(buildInfo, null, 2));
console.log(`Generated build info: ${buildRevision}`);