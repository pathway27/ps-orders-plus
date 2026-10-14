# AI usage

This project was built by **Anguram Shanmugam** with **Claude** (Anthropic) as a pair programmer, working in Claude's agent mode with access to the author's browser. It wasn't "vibe coded": the author set the requirements, ran the extension on his own account, reported bugs, asked for an end-to-end and privacy review, and approves every commit. Commits written with AI help carry a `Co-Authored-By: Claude` trailer, so it's clear in the git history.

## Who did what

| Area | Author (human) | Claude (AI) |
|---|---|---|
| Idea & requirements | Defined the feature set: separate dialog, filtering, sorting, PS Plus vs purchase categories, exports, follow the PlayStation design system | — |
| Guardrails | Set hard limits: read-only, **never purchase anything**, privacy-first | Followed them. Only read-only queries were ever called |
| API discovery | Provided a signed-in session to explore | Traced how playstation.com's Order History drawer gets its data. Found the persisted GraphQL queries and checked them against live responses |
| Code | Reviewed and approved | Wrote `content.js`, `background.js`, `manifest.json` and the icons |
| Design | Chose to match playstation.com | Copied tokens from the live site's CSS (SST font, `#0070cc` blue, `#fcc71d` PS Plus gold, `#f5f7fa` background) |
| Testing | Installed the build, found a crash (`toLowerCase` on null) and asked for a full end-to-end test | Fixed the crash. Ran the end-to-end test in the author's browser (below) and added unit tests |
| Privacy review | Asked for a privacy audit | Found and fixed: on-disk cache not tied to an account, CSV formula injection, raw auth error text, focus escaping the dialog |
| Docs | Asked for README, AI usage and privacy docs; reviewed them | Drafted them |

## How it was verified

All checks ran on the author's real account (hundreds of transactions, hundreds of line items):

- **Data matches Sony:** item totals = transaction totals = amounts actually charged, verified to the smallest unit. No duplicate transactions across pages.
- **Category tabs** add up to the total, and each tab only shows its own category.
- **Search, year filter, all 8 sort orders and month grouping** were each checked against the rendered rows.
- **Every way to open it** (menu item, toolbar icon/deep link, `Alt+Shift+O`, library.playstation.com) and every way to close it (Esc, backdrop click). Page scroll is locked while open and restored after.
- **Network check:** only `web.np.playstation.com` and `image.api.playstation.com` were contacted.
- **Signed-out behaviour:** checked what Sony returns with no session, and mapped it to a friendly "please sign in" message.
- **Unit tests** (`node tests/run.js`): categorization, money formatting for INR, USD and EUR, null-field handling, CSV quoting and formula-injection escaping.

## Known limits (stated, not hidden)

- PS Plus detection is a best guess for items no longer in the Game Library (see README).
- Refunds are handled in code but untested: the test account had none.
- The layout for very narrow windows is in the CSS but wasn't tested on a device.
- The extension depends on Sony's private GraphQL query hashes, which can change without notice.
