// Lists every project folder in the five portfolio areas: what its README says it is, and its last commit date.
// Usage: node scripts/scan-projects.mjs   (the weekly refresh pastes this into its project re-scan)
// Reads only README.md and git metadata; never .env, .account or credential files.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const ROOT = 'D:\\spideyy';
const AREAS = ['Software Development', 'Automation and Agents', 'Research and Experiments', 'Design and UI-UX', 'Video and Motion'];

function readmeSummary(dir) {
  const f = ['README.md', 'readme.md', 'Readme.md'].map(n => path.join(dir, n)).find(p => fs.existsSync(p));
  if (!f) return 'no README';
  const lines = fs.readFileSync(f, 'utf8').split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  const title = (lines.find(l => l.startsWith('#')) || '').replace(/^#+\s*/, '');
  const first = lines.find(l => /^[A-Za-z0-9*_"(]/.test(l) && !l.startsWith('#')) || '';
  return `${title}${title && first ? ': ' : ''}${first}`.replace(/\|/g, '/').slice(0, 160) || 'empty README';
}

function lastCommit(dir) {
  try {
    return execFileSync('git', ['-C', dir, 'log', '-1', '--format=%cs'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() || 'no commits';
  } catch { return 'not a git repo'; }
}

console.log('| area | project | last commit | README says |\n|---|---|---|---|');
for (const area of AREAS) {
  const base = path.join(ROOT, area);
  if (!fs.existsSync(base)) continue;
  for (const e of fs.readdirSync(base, { withFileTypes: true })) {
    if (!e.isDirectory() || e.name.startsWith('.') || e.name === 'node_modules') continue;
    const dir = path.join(base, e.name);
    console.log(`| ${area} | ${e.name} | ${lastCommit(dir)} | ${readmeSummary(dir)} |`);
  }
}
