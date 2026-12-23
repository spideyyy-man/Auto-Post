# LinkedIn agent

The planning app (Content OS) is described in [docs/features.md](docs/features.md). To run it on your own computer with Postiz and WhatsApp, see [docs/install.md](docs/install.md).

A personal LinkedIn agent for Ahamed's professional portfolio. It analyses posts, impressions, engagement, followers and audience, writes a weekly report with what to do next and when, plans 2-3 posts a week, and schedules them once he approves. The skill is `D:\spideyy\.account\claude\skills\linkedin\SKILL.md` (`/linkedin`).

## The week
1. **Sunday 10:00 IST**: a notification, "Time for your LinkedIn report". Its button opens LinkedIn's analytics page; click **Export** (keep "Past 7 days").
2. **A few minutes later**: the agent reads the export, updates the brain, writes `brain\report.md` and drafts the week in `brain\week.md`: for each slot a top suggestion (locked) and up to 2 alternatives (Claude Code headless, Sonnet; it cannot publish). A notification shows the report's headline with a **Review now** button.
3. **Review now** opens Claude Code already running `/linkedin`: the report, a check that last week's posts really went out with their media, any edits you want, and the media for each post. It ends by opening the approval page.
4. **The approval page** (http://127.0.0.1:4517, or the **LinkedIn posts** icon on the desktop) is where you decide. Three tabs, each with filters and search: **Next posts** (every upcoming slot for two weeks with its countdown and why that time, planned or open), **Ideas** (every project in `brain\projects.md`, with **Write a suggestion**, which opens Claude for that project) and **Posted** (past posts with impressions, sortable). **Suggest posts** has Claude write 3 suggestions for each free slot right away, without waiting for Sunday (`-Action plan`, cannot publish). Next posts lists your slots in time order. Each slot shows its locked suggestion exactly as it will go out (text, images, time, checks), with **Send** (then a final "Yes, schedule it"), **Don't send** and **Edit in Claude**; under it, the other suggestions, each with **Lock this one instead** and **Edit in Claude**. Edit in Claude opens a Claude terminal on just that post (it can also prepare its images); type `/exit` or close it and the page jumps to your next post. You can also edit the text and time on the page. Send schedules it in Uplika, reads it back, and only shows "scheduled" when the text, time and number of images match. The post then goes out at its time even with the PC off.
5. **Daily 19:00**: if a post still waiting for a decision is due within 30 hours (or missed its time), a notification with **Open approvals**. If the export is over a week old, it asks again. If last week's report failed, it tries again. Otherwise nothing.

Data comes only from LinkedIn's own Export, clicked by you: no scraping, so it stays within LinkedIn's terms and doesn't break when LinkedIn changes its pages.

## Files
- `brain\` style, post log, ranked projects, insights and timing, `report.md` (+ `reports\` history), this week's plan. Edit by hand any time; your edits are kept.
- `data\exports\` every weekly export, as the original `.xlsx` and parsed `.json`; `last-refresh.txt` marks the export whose report finished.
- `data\outbox\` one file per post you pressed Send on (exactly what you approved) and its `.result.json` read back from Uplika.
- `data\linkedin-posts.json` one-off snapshot of the 20 posts up to 2026-11-21 (historical).
- `scripts\agent.ps1` the scheduled task "LinkedIn agent" and the notification buttons (`-Action auto|review|export|approve`, also via the `linkedin-agent:` URL scheme in HKCU). `-Action plan`, `edit`, `draft` and `send` are started only by the approval page.
- `scripts\approve.mjs` the approval page (`node scripts\test_approve.mjs` checks it).
- `scripts\scan-projects.mjs` every project folder with its last commit and what its README says (used by the weekly refresh).
- `scripts\read-export.py` parses an export (`python scripts\test_read_export.py` checks it).
- `scripts\stats.mjs` averages by kind, weekday and time from `brain\posts.md`.
- `scripts\record-scroll.mjs` 1080p scroll video of a web page.

## By hand
- Get a report now: export from LinkedIn, then `powershell -File scripts\agent.ps1`.
- Open the review: `powershell -File scripts\agent.ps1 -Action review` (or `/linkedin` in Claude Code).
- Open the approval page: `powershell -File scripts\agent.ps1 -Action approve`. It closes itself after 45 idle minutes.
- A scheduled post can still be cancelled in the Uplika dashboard until its time.
- Logs: `logs\`.
- Uplika's LinkedIn connection lasts 60 days (expires 2027-01-09): reconnect at https://uplika.com/dashboard/connections.
