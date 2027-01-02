# Operating Content OS with a computer-use agent

Content OS can be driven through its normal browser interface by an authorized AI agent that operates a browser (Claude, ChatGPT agent mode, Playwright scripts and similar). There is no separate agent API or bypass. The agent signs in like a person, works with the same pages and hits the same server-side permission checks.

## What an agent can rely on

- **Landmarks.** A "Skip to main content" link is the first Tab stop. The sidebar is a `navigation` landmark named **Primary navigation**, and the page content is `main`. Each page has one level-1 heading with the page name.
- **Navigation by name.** Every page is a button in Primary navigation whose accessible name is the page name (for example `LinkedIn`, `Unified Inbox`, `CRM`, `Automation Studio`, `Billing`). On tablet and phone widths, pages that don't fit are listed under the **More pages** button, in a dialog with the same names.
- **Named controls.** Across all 25 pages, at desktop, tablet and mobile sizes, the accessibility tree has no unnamed button, link, field, select, checkbox, tab or option. `scripts/test-computer-use.mjs` checks this on every run.
- **Forms.** Fields have visible labels, so `getByLabel('Content format')` and similar work. Required fields use native validation, so a form that is missing data stays open and the browser reports the invalid field.
- **Dialogs.** Dialogs are modal `dialog` elements named by their heading (for example **Search everything** or **More**). Focus moves into the dialog when it opens, Escape closes it, and focus returns to the control that opened it. Each dialog has a **Close** button.
- **Tabs.** The calendar views (Day, Week, Month, …) are a `tablist` named **Calendar view**. The arrow keys, Home and End move between tabs, Enter or Space selects one, and the selected tab has `aria-selected="true"`.
- **Observable results.** Work in progress is announced in the `#studio-operation` status region (`role="status"`) and outcomes appear as toast notices. Errors in forms use `role="alert"`. An agent should wait for the status region to empty before reading results.
- **Stable hooks.** Where a role and name are ambiguous, key controls also carry `data-testid` attributes (`nav-<Page>`, `more-nav-<Page>`, `btn-search`, `btn-create-post`, `dialog-close`, `cal-tab-<view>`, `login-email`, `login-password`, …). Prefer roles and names, and use test IDs as the fallback.

## Known behaviour and limitations

- **Reloading signs you out.** The session token is held in memory only, never in `localStorage` or cookies. An agent that reloads or opens a new tab must sign in again. This is deliberate.
- **Sensitive actions keep their confirmations.** Publishing, sending messages, deleting records and billing actions go through the same approval settings, confirmation dialogs and role permissions as for a person. Approvals can't be skipped from the UI, and the server enforces roles regardless of what the browser sends.
- **Signing in takes a moment.** Pages opened immediately after sign-in now wait for the workspace to load instead of showing an empty page. Agents should still wait for the page heading and the status region, rather than pausing for a fixed time.
- **Drag and drop has a keyboard alternative.** Calendar posts can be dragged, and every post can also be opened and given a new time with normal form fields.
- **Third-party steps are outside the app.** Instagram, Facebook, LinkedIn and Razorpay sign-in or payment screens belong to those services. Automated tests only use mocked versions of them.

## Security model

Computer-use adds no privileges of its own.

- API calls are authenticated with a bearer token from the sign-in, not with cookies, so a third-party page can't make requests on the user's behalf through the browser (the usual CSRF route).
- Every workspace endpoint checks server-side that the signed-in user is an active member of the workspace named in `X-Workspace-Id`. A forged header is refused (tested).
- API requests are rate-limited per client address (`saas/security.mjs`).
- Provider secrets and the vault key stay on the server. The served page is checked to make sure it doesn't contain the vault key.

Give an agent an account with the least role it needs (roles, from least to most access: viewer, agent, manager, admin, owner), and review what it did in the workspace audit log.

## Testing

```bash
cd linkedin
npm install --no-save --no-package-lock playwright@1
npx playwright install chromium
node scripts/test-computer-use.mjs      # computer-use suite: 3 viewports, all pages, keyboard, forms, security
node scripts/test-cloud-browser.mjs     # existing browser smoke test
```

`test-computer-use.mjs` runs the real preview server and SaaS router against in-memory SQLite, with Supabase Auth and all platform APIs mocked. It:

1. Signs in through the labelled form.
2. Opens every page by its accessible name at 1440×900, 820×1180 and 390×844 (using **More pages** where needed).
3. Audits the accessibility tree for unnamed controls on each page. It first checks that the audit catches a deliberately unnamed button.
4. Fails on any page error, console error, 5xx response or failed request.
5. Checks the skip link, dialog focus handling, Escape, and focus return.
6. Creates a library item through the form and confirms that it was saved.
7. Switches calendar views with the keyboard.
8. Confirms that signed-out requests and cross-workspace requests are refused, and that the vault key is not in the page.

Screenshots are written to `browser-evidence/computer-use-<size>.png`. Both browser tests run in the `browser` job of `.github/workflows/cloud-regression.yml`.

Nothing in these tests talks to live Instagram, LinkedIn, WhatsApp, Razorpay or Supabase. Results for those integrations mean "works against the mock", not "live-tested".
