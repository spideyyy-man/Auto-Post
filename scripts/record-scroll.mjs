// Records a smooth scroll through a web page as JPEG frames + an ffconcat timing file (real Chrome, 1920x1080).
// Usage: node record-scroll.mjs <url> <outDir> [scrollSeconds=55]
// Then: ffmpeg -f concat -safe 0 -i <outDir>/list.ffconcat -vf "fps=30,format=yuv420p" -c:v libx264 -crf 18 -movflags +faststart out.mp4
// Uses playwright-core from project-os (no install needed).
import { chromium } from 'file:///D:/spideyy/Software%20Development/project-os/node_modules/playwright-core/index.mjs';
import fs from 'node:fs';
import path from 'node:path';

const [URL_ARG, OUT] = process.argv.slice(2);
if (!URL_ARG || !OUT) { console.error('usage: node record-scroll.mjs <url> <outDir> [seconds]'); process.exit(1); }
const W = 1920, H = 1080;
fs.mkdirSync(OUT, { recursive: true });

const browser = await chromium.launch({ channel: 'chrome', headless: true });
const page = await browser.newPage({ viewport: { width: W, height: H } });
const cdp = await page.context().newCDPSession(page);

const frames = [];
cdp.on('Page.screencastFrame', async ({ data, metadata, sessionId }) => {
  const f = path.join(OUT, `f${String(frames.length).padStart(5, '0')}.jpg`);
  fs.writeFileSync(f, Buffer.from(data, 'base64'));
  frames.push({ f, t: metadata.timestamp });
  await cdp.send('Page.screencastFrameAck', { sessionId }).catch(() => {});
});

await page.mouse.move(W - 40, H / 2);
await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 92, maxWidth: W, maxHeight: H, everyNthFrame: 1 });
await page.goto(URL_ARG, { waitUntil: 'networkidle' });
await page.waitForTimeout(4500); // let intro animations finish

const total = await page.evaluate(() => document.documentElement.scrollHeight - innerHeight);
console.log('scrollable px:', total);
const SECONDS = Number(process.argv[4] || 55);
const step = 60, tick = 1000 * SECONDS / (total / step);
for (let y = 0; y < total + 400; y += step) {
  await page.mouse.wheel(0, step);
  await page.waitForTimeout(tick);
}
await page.waitForTimeout(3000); // hold on the footer

await cdp.send('Page.stopScreencast');
await browser.close();

// ffconcat with real frame durations, so playback speed matches the recording
const lines = ['ffconcat version 1.0'];
frames.forEach((fr, i) => {
  const next = frames[i + 1]?.t ?? fr.t + 0.1;
  lines.push(`file '${fr.f.replace(/\\/g, '/')}'`, `duration ${(next - fr.t).toFixed(4)}`);
});
lines.push(`file '${frames.at(-1).f.replace(/\\/g, '/')}'`);
fs.writeFileSync(path.join(OUT, 'list.ffconcat'), lines.join('\n'));
const span = frames.at(-1).t - frames[0].t;
console.log(`frames: ${frames.length}, span: ${span.toFixed(1)}s, avg fps: ${(frames.length / span).toFixed(1)}`);
