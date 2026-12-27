# Features on your own computer

Start the app with `start-local.cmd` and open http://127.0.0.1:4600. Everything is kept in the `data` folder.
The app has no password: anyone who can use this computer can use it.

## Connecting accounts

**Settings, Connect your accounts** offers two ways. They can be mixed.

**With [Buffer](https://buffer.com):** press **Sign in with Buffer** and Allow. Every LinkedIn, Facebook, Instagram, YouTube, X, Threads and TikTok
account you have there is added and connected by itself; press **Add new accounts** after adding more on Buffer. No developer app and no key.
Everyone who installs the app uses their own Buffer account. Its free plan holds 3 accounts with no card. Posts and files sent this way pass
through Buffer; a file can be up to 100 MB. YouTube there is meant for Shorts; Instagram and TikTok need a business account.

**Straight from this computer:** nobody in between. LinkedIn, YouTube, Facebook and Instagram need a free developer app of your own, once; a guide
shows one step at a time. Bluesky, Mastodon, Telegram and Discord need no app. Postiz is a third way.

**One press for everyone who installs your build:** create one Google client of type *Desktop app*, then save its two values as the GitHub
repository secrets `COS_GOOGLE_CLIENT_ID` and `COS_GOOGLE_CLIENT_SECRET`. The next build carries them, and YouTube shows
"Sign in with Google" first; those videos go straight from the computer to YouTube, up to 100 a day for all users of the build together. Until Google verifies the app, people see a warning and at most 100 can sign in. The other platforms do not
allow their secret inside a program, so they are not built in.

## WhatsApp

**Chats** shows one-to-one chats from the linked number and sends messages. **New message** also works without linking: it opens WhatsApp
with the text ready. In a linked chat you can send
pictures and files up to 16 MB, open the ones you receive, and keep **Saved replies** for answers you often give. **Not answered** lists the
people still waiting, and Home shows them too. **Chat link** makes a wa.me address; the post editor can put it on a post as the call to action.

**Automations** answer people who write first, also with an away message outside your opening hours. Build one from steps (send a message, ask a question, wait, send to n8n, hand over to me) and
test it beside the editor; the trial sends nothing. Nothing is answered until the automation and **Answer automatically** are both on.
They run only while the app is running, never in groups, stop when someone writes STOP, and pause for 12 hours in a chat you answer yourself.
When several fit, one runs: certain words first, then away, first-time writers, once a day, and last every message. After 12 automatic replies in ten minutes a chat is handed to you.

*Send to n8n* posts `{from, name, message, answers, automation}` to a Webhook node. Return `{"reply": "text"}` with a *Respond to
Webhook* node and that text is sent.

The last 100 messages of up to 300 chats are kept on this computer, encrypted in the desktop app. Unlinking deletes them. Pictures and files are fetched from WhatsApp when you open them and are not stored.

## Facebook, Instagram and YouTube
Built into the app: no Docker and no Postiz. Each needs your own developer app once; press **Connect** beside the
account and the window lists the steps with links. The keys are kept on this computer (encrypted by the desktop app)
and serve every account and brand, so the next sign-in is one press; Facebook and Instagram share one Meta app. For
YouTube, choose the file Google lets you download. With several Pages, the browser asks which one. Meta apps in development mode work for their own admins without review.
Instagram needs a Business or Creator account linked to a Facebook Page. YouTube takes one video per post.

**Through Postiz instead** (optional): the same window has **Connect through Postiz**, for Postiz Cloud or your own
server. Posts sent that way go through that server.

## AI
The AI page holds the AI connection (your own API key or Ollama) and the setup for Claude through MCP.

## Keyboard and appearance
Press **?** for keyboard shortcuts. **Search** (Ctrl K) finds pages, posts, plans, accounts, themes and common actions.
The arrows at the top of the menu (Ctrl B) make it narrow or wide. The menu shows how many plans wait for review, how
many posts need attention, and the next post. Settings, Appearance, offers nine themes, including
automatic, and can switch off the moving backgrounds. Surfaces are see-through; they turn solid when Windows
transparency effects are switched off. The desktop app
reopens at the same size, position and brand. Movement is left out when Windows animations are switched off.

## Brands
The button at the top shows the open brand. Press it to switch, rename or add one (up to 20). Each brand has its own
accounts, content, plans, media, posting connections and backup. What you had before is the first brand, and its
files stay where they were. The AI connection is shared. Each browser tab keeps the brand it opened; reminders cover
the brand on screen. Brands cannot be deleted from the app.

## Workflows
Workflows, New workflow. Steps can check the content, ask for approval, add a note, save a draft post or write a
message. A WhatsApp message step can send to your own number (link WhatsApp first; it is tried for one hour).
**Start by itself** runs a workflow daily or weekly on one piece of content, only while the app is running; a start
missed by more than an hour is skipped. Nothing is published. Three templates are there to start from.

## Home and Reports
Home shows the next post and the coming seven days; press a day to open it. Reports counts posts by week and platform.

## Posting from the app
Settings: add an account, then press **Connect** beside it. Nothing is sent until you connect it and
press **Post now** and confirm, or switch on automatic posting.

| Platform | What you need | Limits |
| --- | --- | --- |
| LinkedIn profile | Your own free LinkedIn developer app (see below) | 3000 characters; up to 9 pictures; no video; company pages are not supported |
| Bluesky | Handle and an app password (never your account password) | 300 characters; 4 pictures of 2 MB, or 1 MP4 |
| Mastodon | Your server's name; you sign in there, with nothing to set up | 4 files; your server sets sizes and length |
| Telegram channel | Bot token from @BotFather; the bot must be a channel administrator | 4096 characters, 1024 with media; pictures 10 MB, video 50 MB |
| Discord | A channel webhook address | 2000 characters; 10 MB of files; mentions do not ping |

**LinkedIn, once:** at linkedin.com/developers create an app, add the products *Share on LinkedIn* and *Sign In with
LinkedIn using OpenID Connect*, and under Auth add the redirect URL `http://localhost:4600/oauth/linkedin`. In the app,
press **Connect** beside your LinkedIn account, paste the Client ID and secret, sign in and press Allow. Sign-in lasts
about 60 days; then connect again.

The link is added under the text. The first comment is not posted.

**Automatic posting** is off for each account until you turn it on. It sends approved plans at their time while the
app is running. It skips anything that was due before you switched it on or more than an hour ago, never sends one
post twice, and never retries when it cannot tell whether a post went through: check the platform, then use **Post
again** if it did not. Restoring a backup switches it off.

Sign-in details are kept in `posting.json` beside the brand's data. The desktop app encrypts them, and the AI key, for
your Windows user; started with `start-local.cmd` they are plain text, and that way cannot read what the desktop app
encrypted. They are not shown in the app again and are not in backups. Disconnect deletes them. Claude, connected through MCP, cannot post.

## Daily copies and the log
The app keeps one copy a day of each brand's plans and library, for the last 14 days it was open. Settings, Backup,
**Go back to this day** replaces the current data with that copy and switches automatic posting off. Pictures and
videos are not in the copies. The desktop app writes problems to `content-os.log`; its tray menu opens the folder.

## Client review
Approvals, select plans, **Make review page**. You get one HTML file with the posts, times and pictures (up to 5 MB
each; videos up to 10 MB; 25 MB in all; larger files are listed by name). Send it yourself. It contains no scripts,
and replies come back to you however you sent it.

## Also here
Content library with per-platform text, images and video; posting times, repeats and drag to reschedule; approvals
and bulk changes; reminders and a calendar file; CSV import and export; results and best times; AI writing help with
your own key; [Claude through MCP](connect-claude.md); backup and restore.
