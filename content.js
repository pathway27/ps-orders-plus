/* PS Order History+ — content script
 * Read-only: calls the same GraphQL queries PlayStation's own "Order History" drawer
 * and Game Library use. Nothing here touches cart / checkout / purchase flows.
 */
(() => {
  if (window.__PSOH__) return;
  window.__PSOH__ = true;

  const API = "https://web.np.playstation.com/api/graphql/v1/op";
  const Q = {
    tx: { op: "transactionHistoryRetrieve", hash: "496f6f30273e14e92498da51447f773b1c9e30c3cfefb8739627c31673d08751", client: "checkout-app" },
    lib: { op: "getPurchasedGameList", hash: "827a423f6a8ddca4107ac01395af2ec0eafd8396fc7fa204aaf9b7ed2eefa168", client: "my-playstation" },
  };
  const extension = globalThis.browser ?? globalThis.chrome;
  const browsing = ["moz-extension:", "chrome-extension:"].includes(location.protocol);
  const SAVED_KEY = "psoh_saved_history_v1";
  const CACHE_TTL = 6 * 60 * 60 * 1000; // 6h

  const CATS = {
    purchased: { label: "Purchased", color: "var(--blue)" },
    psplus: { label: "PS Plus", color: "var(--plus)" },
    free: { label: "Free", color: "var(--green)" },
    subscription: { label: "Subscriptions", color: "var(--purple)" },
    voucher: { label: "Codes & Vouchers", color: "var(--grey)" },
    other: { label: "Other", color: "var(--grey)" },
  };

  // ---------- data ----------
  async function gql(q, variables) {
    const url = `${API}?operationName=${q.op}&variables=${encodeURIComponent(JSON.stringify(variables))}` +
      `&extensions=${encodeURIComponent(JSON.stringify({ persistedQuery: { version: 1, sha256Hash: q.hash } }))}`;
    const res = await fetch(url, {
      credentials: "include",
      headers: { "content-type": "application/json", "apollographql-client-name": q.client },
    });
    const json = await res.json().catch(() => ({}));
    if (json.errors?.length) {
      const code = json.errors[0].extensions?.code || "";
      if (/PERSISTED_QUERY/.test(code)) throw new Error("PlayStation changed its API. An extension update is needed.");
      if (res.status === 401 || /UNAUTH/i.test(code) || /authori[sz]ed|access denied/i.test(json.errors[0].message || "")) throw new Error("Please sign in to your PlayStation account first.");
      throw new Error(json.errors[0].message || "Request failed");
    }
    if (!res.ok) throw new Error(res.status === 401 ? "Please sign in to your PlayStation account first." : `Request failed (${res.status})`);
    return json.data;
  }

  async function fetchTransactions(onProgress) {
    const all = [];
    let endDate = new Date().toISOString();
    for (let page = 0; page < 100; page++) {
      const d = await gql(Q.tx, { startDate: "2008-01-01T00:00:00.000Z", endDate, limit: 100 });
      const t = d.transactionHistoryRetrieve;
      all.push(...(t.transactions || []));
      onProgress?.(all.length);
      if (!t.hasMore || !t.nextEndDate || t.nextEndDate === endDate) break;
      endDate = t.nextEndDate;
    }
    return all;
  }

  async function fetchLibrary() {
    const games = [];
    let start = 0, total = Infinity;
    while (start < total) {
      const d = await gql(Q.lib, { isActive: true, platform: ["ps4", "ps5"], size: 100, start, sortBy: "ACTIVE_DATE", sortDirection: "desc" });
      const r = d.purchasedTitlesRetrieve;
      games.push(...(r.games || []));
      total = r.pageInfo?.totalCount ?? 0;
      if (!r.games?.length) break;
      start += 100;
    }
    return games;
  }

  // "Rs 4,162" / "$59.99" / "59,99 €" → number, using raw integer when consistent
  function money(raw, formatted) {
    if (raw == null) return 0;
    const f = String(formatted || "");
    const digits = f.replace(/\D/g, "");
    const dec = /[.,]\d{2}\D*$/.test(f) ? 2 : 0;
    return digits && Number(digits) === raw && dec ? raw / 100 : raw;
  }

  function normalize(txns, games) {
    const lib = new Map();
    for (const g of games) {
      const cur = lib.get(g.productId) || { membership: g.membership, platforms: new Set() };
      if (g.membership === "PS_PLUS") cur.membership = "PS_PLUS";
      if (g.platform) cur.platforms.add(g.platform);
      lib.set(g.productId, cur);
    }
    const rows = [];
    let fmtSample = null;
    for (const t of txns) {
      const refunded = new Set((t.refundItems || []).map((r) => r.orderItemId));
      const pay = (t.chargeDetails || []).map((c) => c.paymentMethod).filter(Boolean);
      const items = t.purchaseDetails?.productPurchases || [];
      if (!items.length) {
        rows.push({
          id: t.id, date: t.date, name: humanize(t.transactionType) || "Transaction", sku: "", productId: "", category: "other",
          paid: money(t.chargeDetails?.[0]?.rawAmount, t.displayOfTransactionValue), paidFmt: t.displayOfTransactionValue || "",
          original: 0, originalFmt: "", image: "", platforms: "", payment: [...new Set(pay)].join(", "),
          type: humanize(t.transactionType), refunded: false,
        });
        continue;
      }
      for (const p of items) {
        const productId = (p.skuId || "").replace(/-[A-Z]\d{3}$/, "");
        const info = lib.get(productId);
        const paid = money(p.total, p.totalFormatted);
        const original = money(p.originalPrice, p.originalPriceFormatted);
        if (!fmtSample && paid > 0) fmtSample = p.totalFormatted;
        let category;
        if (p.skuType === "SUBSCRIPTION") category = "subscription";
        else if (p.skuType === "VOUCHER") category = "voucher";
        else if (paid > 0) category = "purchased";
        else if (info?.membership === "PS_PLUS" || /PlayStation\s*®?\s*Plus|PS\s*Plus/i.test(p.productName || "")) category = "psplus";
        else if (original > 0 && info?.membership !== "NONE") category = "psplus"; // free + had a store price → monthly game
        else category = "free";
        const imgs = p.imageUrlInfos || [];
        const img = thumb((imgs.find((i) => i.imageType === 10) || imgs[0] || {}).imageUrl);
        rows.push({
          id: `${t.id}-${p.orderItemId}`, txnId: t.id, date: t.date, name: p.productName || "Unknown item",
          sku: p.skuId || "", productId, category, paid, paidFmt: p.totalFormatted, original, originalFmt: p.originalPriceFormatted,
          image: img, platforms: info ? [...info.platforms].sort().join(" / ") : "",
          payment: [...new Set(pay)].join(", "), type: p.skuType === "PRE_ORDER" ? "Pre-order" : humanize(p.skuType),
          refunded: refunded.has(p.orderItemId), inLibrary: !!info,
        });
      }
    }
    return { rows, fmtSample: fmtSample || "Rs 0" };
  }

  // 1024px originals are slow; the image CDN serves thumbnails of the same asset
  const thumb = (u) => (u ? u.replace("https://vulcan.dl.playstation.net/", "https://image.api.playstation.com/vulcan/") + (u.includes("?") ? "" : "?w=112&thumb=true") : "");
  function savedThumbnail(image) {
    if (!image) return "";
    let url;
    try {
      url = new URL(image);
    } catch {
      return "";
    }
    if ((url.protocol !== "https:" && url.protocol !== "http:") || url.port || url.username || url.password) return "";
    const { hostname } = url;
    if (hostname === "image.api.playstation.com" || hostname === "cdn.sp-int.ac.playstation.net" || hostname.endsWith(".dl.playstation.net")) {
      url.protocol = "https:";
      if (hostname === "apollo.dl.playstation.net") url.hostname = "apollo2.dl.playstation.net";
      return url.href;
    }
    return "";
  }
  const humanize = (s) => String(s || "").toLowerCase().replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase());

  // Cache lives in session storage (memory only, wiped when the browser closes) and is only reused
  // after a 1-item probe proves the signed-in account still has the same newest transaction.
  // Signed out → probe fails → nothing cached is shown. Different account → ids differ → refetch.
  async function loadData(force, onProgress) {
    const probe = await gql(Q.tx, { startDate: "2008-01-01T00:00:00.000Z", endDate: new Date().toISOString(), limit: 1 });
    const newestId = probe.transactionHistoryRetrieve?.transactions?.[0]?.id || "none";
    if (!force) {
      const cached = await sendMessage({ type: "PSOH_CACHE_GET" });
      if (cached && cached.newestId === newestId && Date.now() - cached.at < CACHE_TTL) {
        await sendMessage({ type: "PSOH_SAVED_SYNC", data: cached });
        return cached;
      }
    }
    const syncStartedAt = Date.now();
    const [txns, games] = await Promise.all([fetchTransactions(onProgress), fetchLibrary().catch(() => [])]);
    const data = { at: Date.now(), newestId, syncStartedAt, ...normalize(txns, games) };
    await sendMessage({ type: "PSOH_CACHE_SET", data });
    await sendMessage({ type: "PSOH_SAVED_SYNC", data });
    return data;
  }

  async function sendMessage(message) {
    try {
      return (await extension?.runtime.sendMessage(message)) ?? null;
    } catch {
      return null;
    }
  }

  // ---------- formatting ----------
  function makeFmt(sample) {
    const prefix = (sample.match(/^\D*/) || [""])[0];
    const suffix = (sample.match(/\D*$/) || [""])[0];
    const dec = /[.,]\d{2}\D*$/.test(sample) ? 2 : 0;
    const locale = /Rs|₹/.test(sample) ? "en-IN" : /,\d{2}\D*$/.test(sample) ? "de-DE" : "en-US";
    return (n) => prefix + Number(n).toLocaleString(locale, { minimumFractionDigits: dec, maximumFractionDigits: dec }) + suffix;
  }
  const dateFmt = new Intl.DateTimeFormat(undefined, { day: "2-digit", month: "short", year: "numeric" });
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  // ---------- UI ----------
  const state = { data: null, cat: "all", year: "all", q: "", sort: "date-desc", group: true };
  let host, root, fmt;
  let importRequest = 0;
  let savedHistory = { enabled: false };

  const CSS = `
  :host { all: initial; }
  * { box-sizing: border-box; }
  .wrap { --blue:#0070cc; --blue-d:#0064b7; --plus:#e8a800; --plus-bg:#fcc71d; --green:#007a62; --purple:#5a3fbf; --grey:#6b6b6b;
    --ink:#1f1f1f; --ink-2:#6b6b6b; --line:#e5e7eb; --bg:#f5f7fa; --card:#fff;
    font-family: sst, Arial, sans-serif; color: var(--ink); font-size: 14px; line-height: 1.4;
    position: fixed; inset: 0; z-index: 2147483000; display: flex; align-items: center; justify-content: center;
    background: rgba(0,0,0,.6); animation: fade .15s ease-out; }
  .wrap.browse { background: #eaf0f7; }
  @keyframes fade { from { opacity: 0 } }
  .dlg { width: min(1120px, 94vw); height: min(860px, 90vh); background: var(--bg); border-radius: 24px; display: flex; flex-direction: column;
    overflow: hidden; box-shadow: 0 24px 64px rgba(0,0,0,.35); }
  header { background: var(--card); padding: 24px 32px 0; border-bottom: 1px solid var(--line); }
  .top { display: flex; align-items: center; gap: 16px; }
  h1 { font-size: 28px; font-weight: 300; margin: 0; flex: 1; letter-spacing: -.01em; }
  .sub { color: var(--ink-2); font-size: 12px; }
  .icon-btn { width: 40px; height: 40px; border-radius: 50%; border: 0; background: transparent; cursor: pointer; display: grid; place-items: center; color: var(--ink); }
  .icon-btn:hover { background: #ebedf0; }
  .icon-btn:focus-visible, button:focus-visible, select:focus-visible, input:focus-visible { outline: 2px solid var(--blue); outline-offset: 2px; }
  .stats { display: grid; grid-template-columns: repeat(4, 1fr); gap: 12px; margin: 20px 0; }
  .stat { background: var(--bg); border-radius: 12px; padding: 12px 16px; }
  .stat b { display: block; font-size: 22px; font-weight: 600; }
  .stat span { color: var(--ink-2); font-size: 12px; text-transform: uppercase; letter-spacing: .04em; }
  .stat.plus b { color: #b07f00; }
  .tabs { display: flex; gap: 4px; overflow-x: auto; scrollbar-width: none; }
  .tab { border: 0; background: none; padding: 12px 16px; font: inherit; font-size: 14px; color: var(--ink-2); cursor: pointer; border-bottom: 3px solid transparent; white-space: nowrap; }
  .tab:hover { color: var(--ink); }
  .tab[aria-selected="true"] { color: var(--ink); font-weight: 600; border-bottom-color: var(--blue); }
  .tab .n { font-weight: 400; color: var(--ink-2); margin-left: 4px; }
  .bar { display: flex; flex-wrap: wrap; gap: 12px; align-items: center; padding: 16px 32px; }
  .search { flex: 1 1 240px; position: relative; }
  .search input { width: 100%; height: 40px; border-radius: 20px; border: 1px solid #c8ccd2; padding: 0 16px 0 40px; font: inherit; background: var(--card); }
  .search svg { position: absolute; left: 14px; top: 12px; }
  select { height: 40px; border-radius: 20px; border: 1px solid #c8ccd2; padding: 0 12px; font: inherit; background-color: var(--card); cursor: pointer; }
  .btn { height: 40px; border-radius: 20px; padding: 0 20px; font: inherit; font-weight: 600; cursor: pointer; border: 0; display: inline-flex; align-items: center; gap: 8px; }
  .btn.primary { background: var(--blue); color: #fff; }
  .btn.primary:hover { background: var(--blue-d); }
  .btn.ghost { background: transparent; color: var(--ink); border: 1px solid #c8ccd2; }
  .btn.ghost:hover { background: #ebedf0; }
  a.btn { text-decoration: none; }
  .btn:disabled { opacity: .5; cursor: default; }
  .menu-wrap { position: relative; }
  .menu { position: absolute; right: 0; top: 46px; background: var(--card); border-radius: 12px; box-shadow: 0 8px 24px rgba(0,0,0,.18); padding: 8px; min-width: 220px; z-index: 2; }
  .menu button { display: block; width: 100%; text-align: left; border: 0; background: none; padding: 10px 12px; border-radius: 8px; font: inherit; cursor: pointer; }
  .menu button:hover { background: var(--bg); }
  .menu small { display: block; color: var(--ink-2); }
  .toggle { display: inline-flex; align-items: center; gap: 8px; color: var(--ink-2); font-size: 13px; cursor: pointer; user-select: none; }
  .toggle input { accent-color: var(--blue); width: 16px; height: 16px; }
  .list { flex: 1; overflow: auto; padding: 0 32px 24px; }
  .group h2 { font-size: 13px; font-weight: 600; color: var(--ink-2); text-transform: uppercase; letter-spacing: .06em; margin: 16px 0 8px; display: flex; justify-content: space-between; }
  .row { display: grid; grid-template-columns: 56px 1fr auto; gap: 16px; align-items: center; background: var(--card); border-radius: 12px; padding: 12px 16px; margin-bottom: 8px;
    box-shadow: 0 1px 2px rgba(0,0,0,.06); }
  .row img, .row .ph { width: 56px; height: 56px; border-radius: 8px; object-fit: cover; background: #e6e9ee; }
  .name { font-weight: 600; overflow: hidden; text-overflow: ellipsis; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; }
  .meta { color: var(--ink-2); font-size: 12px; margin-top: 4px; display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
  .tag { display: inline-flex; align-items: center; height: 20px; padding: 0 6px; border-radius: 4px; font-size: 11px; font-weight: 600; border: 1px solid currentColor; letter-spacing: .02em; }
  .tag.psplus { background: var(--plus-bg); border-color: var(--plus-bg); color: #1f1f1f; }
  .tag.purchased { color: var(--blue); } .tag.free { color: var(--green); } .tag.subscription { color: var(--purple); }
  .tag.voucher, .tag.other, .tag.plat { color: var(--grey); } .tag.refund { color: #c81b3a; }
  .price { text-align: right; white-space: nowrap; }
  .price b { font-size: 16px; display: block; }
  .price s { color: var(--ink-2); font-size: 12px; }
  .price .save { color: var(--green); font-size: 12px; display: block; }
  .empty, .loading, .error { text-align: center; padding: 80px 16px; color: var(--ink-2); }
  .error { color: #c81b3a; }
  .browse-status, .saved-controls { padding: 0 32px 10px; color: var(--ink-2); }
  .saved-controls { display: flex; flex-wrap: wrap; align-items: center; gap: 12px; }
  .saved-controls .link { min-height: 28px; }
  .spinner { width: 32px; height: 32px; border-radius: 50%; border: 3px solid #d4dce9; border-top-color: var(--blue); margin: 0 auto 16px; animation: spin .8s linear infinite; }
  @keyframes spin { to { transform: rotate(360deg) } }
  footer { padding: 10px 32px; font-size: 12px; color: var(--ink-2); border-top: 1px solid var(--line); background: var(--card); display: flex; justify-content: space-between; }
  .link { background: none; border: 0; color: var(--blue); font: inherit; font-size: 12px; cursor: pointer; padding: 0; }
  @media (max-width: 720px) {
    .dlg { width: 100vw; height: 100vh; border-radius: 0; }
    header, .bar, .list, footer, .browse-status, .saved-controls { padding-left: 16px; padding-right: 16px; }
    .stats { grid-template-columns: repeat(2, 1fr); }
    .row { grid-template-columns: 44px 1fr; } .row img, .row .ph { width: 44px; height: 44px; }
    .price { grid-column: 2; text-align: left; }
  }`;

  const ICON_X = `<svg width="20" height="20" viewBox="0 0 20 20"><path d="M4 4l12 12M16 4L4 16" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>`;
  const ICON_SEARCH = `<svg width="16" height="16" viewBox="0 0 16 16"><circle cx="7" cy="7" r="5.5" stroke="#6b6b6b" stroke-width="1.5" fill="none"/><path d="M11 11l4 4" stroke="#6b6b6b" stroke-width="1.5" stroke-linecap="round"/></svg>`;
  const ICON_REFRESH = `<svg width="18" height="18" viewBox="0 0 20 20"><path d="M16 10a6 6 0 1 1-1.8-4.3M16 3v4h-4" stroke="currentColor" stroke-width="1.8" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

  function open() {
    if (host) return;
    host = document.createElement("div");
    host.id = "ps-orders-plus";
    root = host.attachShadow({ mode: "open" });
    root.innerHTML = `<style>${CSS}</style>
      <div class="wrap${browsing ? " browse" : ""}" part="backdrop">
        <div class="dlg" ${browsing ? "" : 'role="dialog" aria-modal="true"'} aria-labelledby="psoh-title">
          <header>
            <div class="top">
              <h1 id="psoh-title">${browsing ? "Saved orders" : "Order History"}</h1>
              ${browsing ? '<a class="btn ghost" href="https://www.playstation.com/#ps-orders-plus">Open PlayStation</a>' : `
              <button class="icon-btn" data-act="refresh" title="Refresh from PlayStation" aria-label="Refresh">${ICON_REFRESH}</button>
              <button class="icon-btn" data-act="close" title="Close" aria-label="Close">${ICON_X}</button>`}
            </div>
            <div class="stats" id="stats"></div>
            <div class="tabs" role="tablist" id="tabs"></div>
          </header>
          <div class="bar">
            <label class="search">${ICON_SEARCH}<input id="q" type="search" placeholder="Search games, add-ons, subscriptions" aria-label="Search"></label>
            <select id="year" aria-label="Year"><option value="all">All years</option></select>
            <select id="sort" aria-label="Sort">
              <option value="date-desc">Newest first</option><option value="date-asc">Oldest first</option>
              <option value="paid-desc">Price paid: high to low</option><option value="paid-asc">Price paid: low to high</option>
              <option value="orig-desc">Store value: high to low</option><option value="save-desc">Biggest savings</option>
              <option value="name-asc">Name: A–Z</option><option value="name-desc">Name: Z–A</option>
            </select>
            <label class="toggle"><input type="checkbox" id="group" checked> Group by month</label>
            ${browsing ? '<button class="btn ghost" data-act="import">Import JSON</button><input id="import-file" type="file" accept=".json,application/json" hidden>' : '<button class="btn ghost" data-act="browse">Browse saved orders</button>'}
            <div class="menu-wrap">
              <button class="btn primary" data-act="export-menu" aria-haspopup="true" disabled>Export</button>
              <div class="menu" id="menu" hidden>
                <button data-act="csv">CSV<small>Opens in Excel / Google Sheets</small></button>
                <button data-act="json">JSON<small>Import into Saved orders</small></button>
                <button data-act="copy">Copy as table<small>Paste into a spreadsheet</small></button>
              </div>
            </div>
          </div>
          ${browsing ? `
            <div class="saved-controls">
              <label class="toggle"><input id="keep-sync" type="checkbox" disabled> Keep last sync on this device</label>
              <button class="link" data-act="show-saved" hidden>View last sync</button>
              <button class="link" data-act="clear-saved" hidden>Clear saved history</button>
            </div>
            <div id="saved-status" class="browse-status" role="status" hidden></div>
            <div id="import-status" class="browse-status" role="status" hidden></div>` : ""}
          <div class="list" id="list"></div>
          <footer><span id="foot"></span><span id="source-note">${browsing ? "" : "Read-only · data from your PlayStation account"}</span></footer>
        </div>
      </div>`;
    (browsing ? document.body : document.documentElement).appendChild(host);
    document.documentElement.style.overflow = "hidden";

    const $ = (s) => root.querySelector(s);
    root.addEventListener("click", onAction);
    $("#q").addEventListener("input", (e) => { state.q = e.target.value.trim().toLowerCase(); render(); });
    $("#year").addEventListener("change", (e) => { state.year = e.target.value; render(); });
    $("#sort").addEventListener("change", (e) => { state.sort = e.target.value; render(); });
    $("#group").addEventListener("change", (e) => { state.group = e.target.checked; render(); });
    document.addEventListener("keydown", onKey, true);
    if (browsing) {
      root.addEventListener("error", (event) => {
        if (!event.target.matches(".row img")) return;
        const placeholder = document.createElement("div");
        placeholder.className = "ph";
        event.target.replaceWith(placeholder);
      }, true);
      $("#import-file").addEventListener("change", importFile);
      $("#keep-sync").addEventListener("change", (event) => savePreference({ type: "PSOH_SAVED_TOGGLE", enabled: event.target.checked }));
      resetSavedView();
      initializeSavedHistory();
      $("[data-act=import]").focus();
    } else {
      $(".wrap").addEventListener("click", (e) => { if (e.target.classList.contains("wrap")) close(); });
      $("#q").focus();
      load(false);
    }
  }

  function close() {
    host?.remove(); host = root = null;
    document.documentElement.style.overflow = "";
    document.removeEventListener("keydown", onKey, true);
  }
  function onKey(e) {
    if (e.key === "Tab" && host && !browsing) { // keep keyboard focus inside the dialog
      const f = [...root.querySelectorAll("button:enabled, input, select")].filter((el) => el.offsetParent !== null);
      const first = f[0], last = f[f.length - 1], act = root.activeElement;
      if (e.shiftKey && (act === first || !act)) { last.focus(); e.preventDefault(); }
      else if (!e.shiftKey && (act === last || !act)) { first.focus(); e.preventDefault(); }
    }
    if (e.key === "Escape" && host) {
      const menu = root.querySelector("#menu");
      if (!menu.hidden) menu.hidden = true;
      else if (browsing) return;
      else close();
      e.stopPropagation();
    }
  }

  async function load(force) {
    if (!root) return;
    const list = root.querySelector("#list");
    state.data = null;
    root.querySelector("[data-act=export-menu]").disabled = true;
    list.innerHTML = `<div class="loading"><div class="spinner"></div><span id="prog">Loading your orders…</span></div>`;
    try {
      const data = await loadData(force, (n) => { const p = list.querySelector("#prog"); if (p) p.textContent = `Loaded ${n} transactions…`; });
      if (list.isConnected) showData(data);
    } catch (err) {
      if (!list.isConnected) return;
      list.innerHTML = `<div class="error">${esc(err.message)}<br><br><button class="btn ghost" data-act="retry">Try again</button></div>`;
    }
  }

  function showData(data) {
    state.data = data;
    fmt = makeFmt(data.fmtSample);
    buildYearOptions();
    root.querySelector("[data-act=export-menu]").disabled = false;
    render();
  }

  // ---------- saved sync ----------
  async function initializeSavedHistory() {
    let storageChanged = false;
    extension.storage.onChanged.addListener((changes, area) => {
      if (area !== "local" || !Object.hasOwn(changes, SAVED_KEY)) return;
      storageChanged = true;
      applySavedHistory(changes[SAVED_KEY].newValue ?? { enabled: false });
    });
    const saved = await sendMessage({ type: "PSOH_SAVED_GET" });
    if (!storageChanged && saved) applySavedHistory(saved);
    root.querySelector("#keep-sync").disabled = false;
    if (!saved && !storageChanged) showSavedStatus("Could not read the saved history.");
  }

  function applySavedHistory(saved) {
    savedHistory = saved;
    if (!state.data?.fileName) {
      if (saved.snapshot) showData(saved.snapshot);
      else resetSavedView();
    }
    renderSavedControls();
  }

  function renderSavedControls() {
    root.querySelector("#keep-sync").checked = savedHistory.enabled;
    root.querySelector("[data-act=show-saved]").hidden = !savedHistory.snapshot || !state.data?.fileName;
    root.querySelector("[data-act=clear-saved]").hidden = !savedHistory.snapshot;
    root.querySelector("#source-note").textContent = state.data?.fileName ? "Local file · stored in this tab" :
      savedHistory.snapshot ? "PSN sync · stored on this device" : "";
  }

  function resetSavedView() {
    state.data = null;
    resetFilters();
    root.querySelector("#stats").replaceChildren();
    root.querySelector("#tabs").replaceChildren();
    root.querySelector("#year").replaceChildren(new Option("All years", "all"));
    root.querySelector("#foot").textContent = "";
    root.querySelector("[data-act=export-menu]").disabled = true;
    root.querySelector("#menu").hidden = true;
    const empty = document.createElement("div");
    empty.className = "empty";
    empty.textContent = savedHistory.enabled ? "No saved sync yet. Open your PlayStation order history to sync, or import a JSON export." :
      "Import a JSON export, or turn on Keep last sync on this device to save your PSN orders here.";
    root.querySelector("#list").replaceChildren(empty);
  }

  function resetFilters() {
    state.cat = state.year = "all";
    state.q = root.querySelector("#q").value = "";
  }

  function showSavedStatus(message) {
    const status = root.querySelector("#saved-status");
    status.textContent = message;
    status.hidden = !message;
  }

  async function savePreference(message) {
    const keep = root.querySelector("#keep-sync");
    const clear = root.querySelector("[data-act=clear-saved]");
    keep.disabled = clear.disabled = true;
    showSavedStatus("");
    const success = await sendMessage(message);
    keep.disabled = clear.disabled = false;
    if (!success) {
      renderSavedControls();
      showSavedStatus("Could not update the saved history.");
    }
  }

  function buildYearOptions() {
    const years = [...new Set(state.data.rows.map((r) => r.date.slice(0, 4)))].sort().reverse();
    root.querySelector("#year").innerHTML = `<option value="all">All years</option>` + years.map((y) => `<option value="${y}">${y}</option>`).join("");
    if (!years.includes(state.year)) state.year = "all";
    root.querySelector("#year").value = state.year;
  }

  function baseFiltered() {
    return state.data.rows.filter((r) =>
      (state.year === "all" || r.date.startsWith(state.year)) &&
      (!state.q || String(r.name || "").toLowerCase().includes(state.q) || String(r.sku || "").toLowerCase().includes(state.q)));
  }
  function filtered(base = baseFiltered()) {
    const rows = base.filter((r) => state.cat === "all" || r.category === state.cat);
    const [k, dir] = state.sort.split("-");
    const s = dir === "asc" ? 1 : -1;
    const key = { date: (r) => r.date, paid: (r) => r.paid, orig: (r) => r.original, save: (r) => r.original - r.paid, name: (r) => String(r.name || "").toLowerCase() }[k];
    return rows.sort((a, b) => (key(a) > key(b) ? s : key(a) < key(b) ? -s : 0));
  }

  function render() {
    if (!root || !state.data) return;
    const base = baseFiltered();
    const sum = (arr, f) => arr.reduce((t, r) => t + f(r), 0);

    // stats reflect year + search (not category) so the tabs stay comparable
    const spent = sum(base, (r) => (r.refunded ? 0 : r.paid));
    const plus = base.filter((r) => r.category === "psplus");
    const bought = base.filter((r) => r.category === "purchased");
    root.querySelector("#stats").innerHTML = `
      <div class="stat"><b>${esc(fmt(spent))}</b><span>Total spent</span></div>
      <div class="stat"><b>${bought.length}</b><span>Items purchased</span></div>
      <div class="stat plus"><b>${plus.length}</b><span>PS Plus games claimed</span></div>
      <div class="stat"><b>${esc(fmt(sum(plus, (r) => r.original)))}</b><span>PS Plus store value</span></div>`;

    const counts = { all: base.length };
    base.forEach((r) => (counts[r.category] = (counts[r.category] || 0) + 1));
    const tabs = [["all", "All"], ...Object.entries(CATS).map(([k, v]) => [k, v.label])].filter(([k]) => k === "all" || counts[k]);
    if (!tabs.some(([k]) => k === state.cat)) state.cat = "all";
    root.querySelector("#tabs").innerHTML = tabs.map(([k, l]) =>
      `<button class="tab" role="tab" data-cat="${k}" aria-selected="${state.cat === k}">${l}<span class="n">${counts[k] || 0}</span></button>`).join("");

    const rows = filtered(base);
    const list = root.querySelector("#list");
    if (!rows.length) { list.innerHTML = `<div class="empty">No orders match these filters.</div>`; }
    else if (state.group && state.sort.startsWith("date")) {
      const groups = new Map();
      rows.forEach((r) => { const k = r.date.slice(0, 7); (groups.get(k) || groups.set(k, []).get(k)).push(r); });
      list.innerHTML = [...groups].map(([k, rs]) => {
        const label = new Date(k + "-01T00:00:00").toLocaleDateString(undefined, { month: "long", year: "numeric" });
        return `<section class="group"><h2><span>${label}</span><span>${rs.length} · ${esc(fmt(sum(rs, (r) => r.paid)))}</span></h2>${rs.map(rowHtml).join("")}</section>`;
      }).join("");
    } else list.innerHTML = rows.map(rowHtml).join("");

    const source = state.data.fileName || `${browsing ? "Last synced" : "Updated"} ${new Date(state.data.at).toLocaleString()}`;
    root.querySelector("#foot").textContent = `Showing ${rows.length} of ${state.data.rows.length} items · ${source}`;
  }

  function rowHtml(r) {
    const image = browsing ? savedThumbnail(r.image) : r.image;
    const save = r.original > r.paid && r.category === "purchased" ? `<span class="save">Saved ${esc(fmt(r.original - r.paid))}</span>` : "";
    const strike = r.original > r.paid ? `<s>${esc(r.originalFmt)}</s>` : "";
    return `<div class="row">
      ${image ? `<img loading="lazy"${browsing ? ' referrerpolicy="no-referrer"' : ""} src="${esc(image)}" alt="">` : `<div class="ph"></div>`}
      <div><div class="name" title="${esc(r.name)}">${esc(r.name)}</div>
        <div class="meta"><span class="tag ${r.category}">${CATS[r.category].label === "Subscriptions" ? "Subscription" : CATS[r.category].label}</span>
          ${r.platforms ? r.platforms.split(" / ").map((p) => `<span class="tag plat">${esc(p)}</span>`).join("") : ""}
          ${r.type === "Pre-order" ? `<span class="tag plat">Pre-order</span>` : ""}
          ${r.refunded ? `<span class="tag refund">Refunded</span>` : ""}
          <span>${dateFmt.format(new Date(r.date))}</span>${r.payment ? `<span>· ${esc(r.payment)}</span>` : ""}</div></div>
      <div class="price"><b>${r.paid ? esc(r.paidFmt || fmt(r.paid)) : "Free"}</b>${strike}${save}</div></div>`;
  }

  // ---------- import ----------
  function parseImport(text) {
    let rows;
    try {
      rows = JSON.parse(text);
    } catch {
      throw new Error("This file contains invalid JSON.");
    }
    if (!Array.isArray(rows)) throw new Error("Choose a JSON export from PS Order History+.");

    const textFields = ["id", "txnId", "sku", "productId", "paidFmt", "originalFmt", "platforms", "payment", "type", "image"];
    return rows.map((row, index) => {
      if (!row || typeof row.name !== "string" || typeof row.date !== "string" ||
          !/^\d{4}-\d{2}-\d{2}(?:T[\d:.+\-]+Z?)?$/.test(row.date) || !Number.isFinite(Date.parse(row.date)) ||
          typeof row.category !== "string" || !Object.hasOwn(CATS, row.category) ||
          !Number.isFinite(row.paid) || !Number.isFinite(row.original)) {
        throw new Error(`Order ${index + 1} is invalid. Choose a JSON export from PS Order History+.`);
      }
      const { name, date, category, paid, original } = row;
      const order = { name, date, category, paid, original, refunded: row.refunded === true };
      for (const field of textFields) {
        if (typeof row[field] === "string" || row[field] === null) order[field] = row[field];
      }
      if (typeof row.inLibrary === "boolean") order.inLibrary = row.inLibrary;
      return order;
    });
  }

  async function importFile(event) {
    const input = event.target;
    const file = input.files[0];
    if (!file) return;
    input.value = "";
    const request = ++importRequest;
    const status = root.querySelector("#import-status");
    status.hidden = true;
    try {
      const text = await file.text().catch(() => { throw new Error("Could not read this file."); });
      if (request !== importRequest) return;
      const rows = parseImport(text);
      const fmtSample = rows.find((r) => r.paid > 0 && r.paidFmt)?.paidFmt ||
        rows.find((r) => r.original > 0 && r.originalFmt)?.originalFmt || "0.00";
      resetFilters();
      showData({ rows, fmtSample, fileName: file.name });
      renderSavedControls();
    } catch (error) {
      if (request !== importRequest) return;
      status.textContent = error.message;
      status.hidden = false;
    }
  }

  // ---------- export ----------
  const COLS = [
    ["Date", (r) => r.date.slice(0, 10)], ["Name", (r) => r.name], ["Category", (r) => CATS[r.category].label],
    ["Type", (r) => r.type], ["Platform", (r) => r.platforms], ["Price paid", (r) => r.paid], ["Store price", (r) => r.original],
    ["Saved", (r) => Math.max(0, r.original - r.paid)], ["Payment", (r) => r.payment], ["Refunded", (r) => (r.refunded ? "Yes" : "No")],
    ["SKU", (r) => r.sku], ["Transaction ID", (r) => r.txnId || r.id],
  ];
  function toDelimited(rows, sep) {
    const cell = (v) => {
      let s = String(v ?? "");
      if (typeof v === "string" && /^[=+\-@\t\r]/.test(s)) s = "'" + s; // block spreadsheet formula injection
      return sep === "," && /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s.replace(/[\t\n]/g, " "); };
    return [COLS.map((c) => c[0]).join(sep), ...rows.map((r) => COLS.map(([, f]) => cell(f(r))).join(sep))].join("\n");
  }
  function download(name, text, type) {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([text], { type }));
    a.download = name; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
  function fileBase() {
    const parts = ["playstation-orders", state.cat !== "all" ? state.cat : "", state.year !== "all" ? state.year : "", new Date().toISOString().slice(0, 10)];
    return parts.filter(Boolean).join("_");
  }

  async function onAction(e) {
    const tab = e.target.closest("[data-cat]");
    if (tab) { state.cat = tab.dataset.cat; render(); return; }
    const btn = e.target.closest("[data-act]");
    const menu = root.querySelector("#menu");
    if (!btn) { menu.hidden = true; return; }
    const act = btn.dataset.act;
    if (act !== "export-menu") menu.hidden = true;
    if (act === "close") close();
    else if (act === "browse") sendMessage({ type: "PSOH_BROWSE" });
    else if (act === "import") root.querySelector("#import-file").click();
    else if (act === "clear-saved") savePreference({ type: "PSOH_SAVED_CLEAR" });
    else if (act === "show-saved") {
      if (savedHistory.snapshot) {
        resetFilters();
        showData(savedHistory.snapshot);
        renderSavedControls();
      }
    }
    else if (act === "refresh" || act === "retry") load(true);
    else if (act === "export-menu") menu.hidden = !menu.hidden;
    else if (act === "csv") download(fileBase() + ".csv", "﻿" + toDelimited(filtered(), ","), "text/csv;charset=utf-8");
    else if (act === "json") download(fileBase() + ".json", JSON.stringify(filtered(), null, 2), "application/json");
    else if (act === "copy") {
      await navigator.clipboard.writeText(toDelimited(filtered(), "\t"));
      btn.firstChild.textContent = "Copied ✓";
      setTimeout(() => (btn.firstChild.textContent = "Copy as table"), 1500);
    }
  }

  // ---------- entry points ----------
  if (browsing) {
    open();
    return;
  }

  // Remove anything older versions left on disk.
  try {
    extension?.storage?.local?.remove(["psoh_cache_v1", "psoh_cache_v2"]).catch(() => {});
  } catch {}

  // 1) Add "Order History+" right under PlayStation's own "Order History" in the profile menu
  function injectMenuItem() {
    // PlayStation has rendered this item as both <button …#button> and <a …#link>
    const orig = document.querySelector('[data-qa$="order-history#button"], [data-qa$="order-history#link"]');
    if (!orig || document.querySelector("[data-psoh-menu]")) return;
    const li = orig.closest("li") || orig;
    const clone = li.cloneNode(true);
    const b = clone.matches("a, button") ? clone : clone.querySelector("a, button");
    clone.setAttribute("data-psoh-menu", "");
    b.removeAttribute("data-qa"); b.removeAttribute("data-track-click"); b.removeAttribute("data-telemetry-meta"); b.removeAttribute("href");
    const label = [...b.querySelectorAll("*")].reverse().find((n) => n.childElementCount === 0 && /Order History/.test(n.textContent)) || b;
    label.textContent = "Order History+";
    b.addEventListener("click", (e) => {
      e.preventDefault(); e.stopPropagation();
      document.querySelector('[data-qa$="dropdown-toggler"][aria-expanded="true"]')?.click(); // close PlayStation's menu
      open();
    });
    li.after(clone);
  }
  new MutationObserver(injectMenuItem).observe(document.documentElement, { childList: true, subtree: true });
  injectMenuItem();

  // 2) Toolbar icon (via background.js) and 3) deep link #ps-orders-plus
  extension?.runtime.onMessage.addListener((m) => { if (m?.type === "PSOH_OPEN") open(); });
  if (location.hash === "#ps-orders-plus") open();
  // 4) Keyboard: Alt+Shift+O
  document.addEventListener("keydown", (e) => { if (e.altKey && e.shiftKey && e.code === "KeyO") open(); });

  window.__PSOH_OPEN__ = open; // handy for debugging from DevTools
})();
