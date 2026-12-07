# Privacy

PS Order History+ is built so that your purchase history stays between **your browser and Sony**. There's no server of ours, no analytics and no tracking.

## At a glance

| Question | Answer |
|---|---|
| Does it send my data anywhere? | **No.** The only network requests go to Sony: `web.np.playstation.com` for your orders and library, and PlayStation image servers for game thumbnails. These are the same requests playstation.com itself makes. |
| Does it see my password? | **No.** It uses the session you're already signed in with. It never shows a login form or handles credentials. |
| What permissions does it ask for? | `storage` for the session cache and optional local copy, plus site access to `www.playstation.com` and `library.playstation.com` for the dialog and toolbar shortcut. |
| Does it store my orders? | It caches your orders in memory. You can choose to keep the last PSN sync on this device. |
| Can it buy anything? | **No.** It only calls read-only queries and never touches the cart or checkout. |
| Analytics or telemetry? | None. |

## What's kept and where

| Data | Kept? | Where | How long |
|---|---|---|---|
| Item name, date, price, SKU, platform, thumbnail URL | Yes | Extension session storage (memory) | Reused for up to 6 hours. Cleared when the browser closes |
| Payment *method* label (e.g. `VISA`, `VOUCHER`) | Yes | same | same |
| Card numbers, voucher/redeem codes, billing address | **Never read or stored** | none | none |
| Your PSN sign-in, tokens | **Never read or stored** | none | none |

### Shared computers

Cached data is only reused after a quick one-item check against Sony confirms the **same account is still signed in** (its newest transaction matches). So:

- **Signed out:** the check fails, nothing cached is shown, and you're asked to sign in.
- **Someone else signs in:** their newest transaction differs, so the cache is thrown away and their own data is fetched.
- **The browser closes:** session storage is wiped.

Older versions (≤ 1.0.1) kept a cache on disk. Version 1.1.0 deletes it on first run.

### Optional saved PSN sync

**Keep last sync on this device** stores one copy of your most recent successful PSN sync in this browser profile. **Saved orders** can show that copy after you sign out of PlayStation or restart the browser, as long as the browser retains the extension’s storage. Firefox normally clears temporary add-on storage on shutdown. Anyone who can use this browser profile can open the saved copy. **Clear saved history** removes the copy. Turning the setting off also stops future syncs from being saved. The live PlayStation view still checks your signed-in session before showing order history.

## Imports and exports

When you import a saved JSON file, the extension reads it locally and keeps the orders in memory in the **Saved orders** tab. Imported orders are cleared when you close or reload the tab. When online, the browser requests thumbnails from PlayStation image servers. Orders remain browsable offline, with placeholders for unavailable thumbnails.

CSV, JSON and "copy as table" are created **inside your browser** and saved directly to your computer or clipboard. Nothing is uploaded. In CSV files, any value starting with `=`, `+`, `-` or `@` is prefixed with `'` so it can't run as a formula when opened in a spreadsheet (CSV formula injection).

## Verify it yourself

- Read `manifest.json`: it has one permission and two hosts.
- Open DevTools → Network while the dialog loads. Requests go to PlayStation domains.
- Search the code for `fetch(`. There's one call site, and it points to Sony's GraphQL endpoint.

## Regulations

No personal data is collected or processed by the developer, so there's no data controller relationship (GDPR / India DPDP Act). The extension only displays data you can already see on playstation.com.
