// Prints average impressions by weekday, IST time band and kind of post, from the table in brain/posts.md.
// Usage: node scripts/stats.mjs
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const file = fileURLToPath(new URL('../brain/posts.md', import.meta.url));
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const band = h => (h < 6 ? 'night 00-06' : h < 12 ? 'morning 06-12' : h < 17 ? 'afternoon 12-17' : 'evening 17-24');

// Rows of the main table: | 2026-11-21 16:21 | kind | project | hook | impressions | id |
const posts = fs.readFileSync(file, 'utf8').split('## Scheduled')[0].split('\n')
  .map(l => l.match(/^\|\s*(\d{4}-\d{2}-\d{2}) (\d{2}):\d{2}\s*\|\s*([^|]+?)\s*\|(?:[^|]*\|){2}\s*(\d+)\s*\|/))
  .filter(Boolean)
  .map(([, date, hour, kind, imp]) => ({ day: DAYS[new Date(date + 'T00:00:00Z').getUTCDay()], band: band(+hour), kind, imp: +imp }));
if (!posts.length) { console.error('No post rows found in brain/posts.md'); process.exit(1); }

function table(title, key) {
  const g = {};
  for (const p of posts) (g[p[key]] ??= []).push(p.imp);
  const rows = Object.entries(g).map(([k, v]) => [k, v.length, Math.round(v.reduce((a, b) => a + b, 0) / v.length)])
    .sort((a, b) => b[2] - a[2]);
  return `| ${title} | posts | avg impressions |\n|---|---|---|\n` + rows.map(r => `| ${r.join(' | ')} |`).join('\n');
}

const total = posts.reduce((a, p) => a + p.imp, 0);
console.log(`${posts.length} posts, avg ${Math.round(total / posts.length)} impressions. Posts under 7 days old are undercounted.\n`);
console.log(table('Kind', 'kind') + '\n');
console.log(table('Weekday (IST)', 'day') + '\n');
console.log(table('Time (IST)', 'band'));
