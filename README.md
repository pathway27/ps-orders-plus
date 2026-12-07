# PS Order History+

A browser extension for Firefox and Chromium that opens your **PlayStation Store order history** on playstation.com. You can filter, sort and export it, or browse a saved JSON export offline. It keeps **PS Plus games you claimed** separate from things you actually paid for.

It's styled to look like part of playstation.com (Sony's SST font, the PlayStation blue, pill buttons and the gold PS Plus tag), so it doesn't feel like a different app.

> Unofficial. Not affiliated with or endorsed by Sony Interactive Entertainment. "PlayStation" and "PS Plus" are trademarks of their owners.

## Features

| | |
|---|---|
| **Categories** | Purchased · PS Plus · Free · Subscriptions · Codes & Vouchers, each tab with a count |
| **Filter** | Search by name or SKU, filter by year |
| **Sort** | Newest/oldest, price paid, store value, biggest savings, name A–Z / Z–A |
| **Stats** | Total spent, items purchased, PS Plus games claimed, store value of those games |
| **Group by month** | Each month shows its item count and amount spent |
| **Import** | Open a JSON export from PS Order History+ to browse its orders offline |
| **Keep last sync** | Optionally save your most recent PSN sync on this device for offline browsing after a restart |
| **Export** | CSV (Excel/Sheets-ready), JSON, or copy as a table. Exports follow the current filters |
| **Ways to open it** | On PlayStation, use the toolbar, the profile menu or `Alt + Shift + O`. On other sites, the toolbar opens **Saved orders** |

## Install

### Chrome, Edge, Brave and other Chromium browsers (121+)

1. Download or clone this repo.
2. Open your browser's extensions page (`chrome://extensions` in Chrome) and turn on **Developer mode**.
3. Click **Load unpacked** and pick this folder.
4. Sign in on [playstation.com](https://www.playstation.com) and open **Order History+** from your profile menu.

### Firefox (128+)

1. Get `ps-order-history-plus-firefox.zip` from releases. To build it from this repo, run `npm ci` and `npm run build`.
2. Open `about:debugging#/runtime/this-firefox` and click **Load Temporary Add-on**.
3. Select the ZIP as-is. Refresh any PlayStation tabs you already had open.

Firefox removes temporary add-ons when it restarts. Load the ZIP again after restarting.

## Browse saved orders

To keep a PSN sync, open **Saved orders** from the toolbar on a new tab and turn on **Keep last sync on this device**. Then open your PlayStation order history while signed in. The saved copy shows its last sync time and is available offline. **Clear saved history** removes the copy. Use **Refresh** in the live dialog to save a fresh copy, or turn off the setting to clear the copy and stop saving future syncs.

The copy survives restarts when the extension stays installed. Firefox normally clears temporary add-on storage when it shuts down. To test persistence with the ZIP, use the same Firefox profile and follow Mozilla’s instructions for preserving temporary add-on storage. These Firefox preferences apply to all add-ons in that profile. [Mozilla’s Firefox persistence guide](https://extensionworkshop.com/documentation/develop/testing-persistent-and-restart-features/#what-do-i-do-to-ensure-i-can-test-my-extension)

To browse a file instead:

1. On PlayStation, open **Order History+** and select **Export → JSON**. Clear any filters first if you want the full history.
2. Click **Browse saved orders**, or click the extension toolbar icon from another site or a new tab.
3. Select **Import JSON** and choose the export. You can search, filter, sort, and export the results again without a PlayStation sign-in or internet connection. Thumbnails load from PlayStation when online. Closing or reloading the tab clears the imported view.

## How it works

```
playstation.com page
 └─ content.js (isolated world)
     ├─ adds "Order History+" to the profile menu
     ├─ fetch → web.np.playstation.com  transactionHistoryRetrieve  (orders, paged by date)
     ├─ fetch → web.np.playstation.com  getPurchasedGameList        (library: PS Plus flag, platform)
     ├─ normalize → one row per item, sorted into a category
     └─ renders the dialog in a Shadow DOM (the site's CSS can't break it, and it can't break the site)
background.js → toolbar icon, session cache, and optional local copy
```

These are the same read-only GraphQL queries that PlayStation's own Order History drawer and Game Library page use. They run with your existing signed-in session, so the extension never sees or handles a password.

**How items are categorized**

1. `SUBSCRIPTION` SKU → Subscriptions
2. `VOUCHER` SKU → Codes & Vouchers
3. Price paid > 0 → Purchased
4. Game Library flags it as PS Plus, or the name mentions PlayStation Plus → PS Plus
5. Free, but it had a store price, and the library doesn't say it's a regular entitlement → PS Plus (monthly game)
6. Anything else that's free → Free (free-to-play games, demos, free add-ons)

Rule 5 is a best guess. Sony's order data has no "came from PS Plus" field, so an occasional 100%-off promo can land in the PS Plus tab.

## Privacy

Short version: **your data never leaves your browser**, except to go back to Sony's own servers. See [PRIVACY.md](PRIVACY.md) for details.

## Development

Chromium can load the working tree directly. For Firefox, run `npm run build` after editing, then use **Reload** on the temporary add-on card in `about:debugging#/runtime/this-firefox`. Refresh your PlayStation tab after reloading the extension.

If you use mise, run `mise install` to install the Node.js version pinned in `mise.toml`.

```bash
npm ci         # install the ZIP build dependency
npm run build  # create ps-order-history-plus-firefox.zip
npm test
```

If Sony changes its API, the dialog says *"PlayStation changed its API"*. Update the two `sha256Hash` values at the top of `content.js`. To find them, open PlayStation's own Order History drawer or Game Library page and look in DevTools → Network for the `operationName` request's `extensions` parameter.

## AI usage

Built with Claude (Anthropic) as a pair programmer, directed and verified by the author. See [AI_USAGE.md](AI_USAGE.md) for who did what.

## License

[MIT](LICENSE) © 2026 Anguram Shanmugam
