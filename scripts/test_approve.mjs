// Self-check for approve.mjs: week.md round trip, the send checks and the Uplika read-back verification.
// Usage: node scripts/test_approve.mjs
import assert from 'node:assert/strict';
import { parseWeek, updatePost, lockPost, checks, verify } from './approve.mjs';

const src = `# Week of 2026-11-30 (Mon) to 2026-12-06 (Sun)
Refreshed: x

## Post 1 · Tue 2026-12-01 09:00 IST · project showcase · Command Center   [status: drafted]
Why: top ranked
Media: none.

First line.

Second paragraph.

## Post 2 · Thu 2026-12-03 19:00 IST · build story · JARVIS   [status: drafted]
Why: second
Media: 3 screenshots, not taken yet

Body two.

## Refresh problems
- none
`;

const { posts } = parseWeek(src);
assert.equal(posts.length, 2);
assert.deepEqual([posts[0].n, posts[0].date, posts[0].time, posts[0].kind, posts[0].project, posts[0].status], [1, '2026-12-01', '09:00', 'project showcase', 'Command Center', 'drafted']);
assert.equal(posts[0].text, 'First line.\n\nSecond paragraph.');
assert.equal(posts[1].media, '3 screenshots, not taken yet');

// No-op update keeps every post the same; other sections survive.
const same = updatePost(src, '1a', {});
assert.deepEqual(parseWeek(same).posts.map(p => [p.text, p.status, p.why]), posts.map(p => [p.text, p.status, p.why]));
assert.match(same, /## Refresh problems\n- none/);

// Moving the date rewrites the weekday; status, text and files are written where agent.ps1 and the parser expect them.
const moved = updatePost(src, '1a', { date: '2026-12-02', time: '18:30', status: 'scheduled post_abc', text: 'New text.', files: ['C:\\a.png'] });
assert.match(moved, /^## Post 1 · Wed 2026-12-02 18:30 IST · project showcase · Command Center   \[status: scheduled post_abc\]$/m);
const m = parseWeek(moved).posts[0];
assert.deepEqual([m.text, m.files, m.why], ['New text.', ['C:\\a.png'], 'top ranked']);
assert.equal(parseWeek(moved).posts[1].text, 'Body two.');

// Suggestions: an "option" shares its slot number; Lock swaps it with the locked post and keeps the slot's time.
const withOpt = src.replace('## Post 2 ·', `## Post 1 · Wed 2026-12-02 10:00 IST · build story · JARVIS   [status: option]
Why: alternative
Media: none

Option text.

## Post 2 ·`);
const op = parseWeek(withOpt).posts;
assert.deepEqual(op.map(p => p.key), ['1a', '1b', '2a']);
const swapped = parseWeek(lockPost(withOpt, '1b')).posts;
assert.deepEqual(swapped.map(p => [p.key, p.status, p.date, p.time]), [['1a', 'option', '2026-12-01', '09:00'], ['1b', 'drafted', '2026-12-01', '09:00'], ['2a', 'drafted', '2026-12-03', '19:00']]);
assert.equal(swapped[1].text, 'Option text.');
assert.throws(() => lockPost(withOpt, '1a'), /already the locked one/);
assert.throws(() => lockPost(updatePost(withOpt, '1a', { status: 'scheduled post_x' }), '1b'), /scheduled post_x/);
assert.equal(parseWeek(lockPost(updatePost(withOpt, '1a', { status: 'skipped' }), '1b')).posts[0].status, 'option');

// Checks: text-only is fine, unprepared media blocks, a past or too-close slot blocks.
const now = Date.parse('2026-12-01T00:00:00+05:30');
assert.ok(checks(posts[0], now).every(c => c.ok));
assert.ok(!checks(posts[1], now).every(c => c.ok), 'planned media that is not prepared must block Send');
assert.ok(!checks(posts[0], Date.parse('2026-12-01T08:50:00+05:30')).every(c => c.ok), 'under 15 minutes must block');
assert.ok(!checks({ ...posts[0], files: ['C:\\nope\\missing.png'] }, now).every(c => c.ok), 'missing file must block');
assert.ok(!checks({ ...posts[0], text: 'x'.repeat(3001) }, now).every(c => c.ok), 'over 3000 characters must block');

// Verification of what Claude read back from Uplika.
const approved = { text: 'Hello\n\nWorld', scheduledAt: '2026-12-01T09:00:00+05:30', files: [{}, {}] };
const good = { postId: 'post_1', status: 'scheduled', content: 'Hello\r\n\r\nWorld ', mediaCount: 2, scheduledAt: '2026-12-01T03:30:00.000Z' };
assert.equal(verify(approved, good), 'scheduled post_1');
assert.match(verify(approved, { ...good, mediaCount: 0 }), /^failed: post_1 was created but 0 of 2 files/);
assert.match(verify(approved, { ...good, content: 'Hello' }), /text differs/);
assert.match(verify(approved, null), /^failed: .*no result/);
assert.match(verify(approved, { error: 'account_expired [x]' }), /^failed: account_expired x$/);
assert.ok(!verify(approved, { error: 'a]b' }).includes(']'), 'a status must never contain ] (it would break the heading)');

console.log('approve.mjs self-check passed');
