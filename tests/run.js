// Unit tests (no browser needed): node tests/run.js
const fs = require("fs");
const path = require("path");
const assert = require("assert/strict");
const vm = require("node:vm");

// Load content.js in a stub environment and expose its internal helpers.
let src = fs.readFileSync(path.join(__dirname, "..", "content.js"), "utf8");
src = src.replace("window.__PSOH_OPEN__ = open;", "window.__T = { normalize, makeFmt, toDelimited, money, parseImport, savedThumbnail };");
global.window = {};
global.location = { hash: "" };
global.document = { documentElement: {}, querySelector: () => null, addEventListener() {} };
global.MutationObserver = class { observe() {} };
eval(src);
const { normalize, makeFmt, toDelimited, money, parseImport, savedThumbnail } = window.__T;

const NB = " "; // Sony uses a non-breaking space in "Rs 0"
const item = (o) => ({ skuId: "EP1-CUSA1_00-GAME-E001", skuType: "STANDARD", productName: "Game", total: 0, totalFormatted: `Rs${NB}0`,
  originalPrice: 0, originalPriceFormatted: `Rs${NB}0`, orderItemId: "1", imageUrlInfos: [{ imageType: 10, imageUrl: "https://vulcan.dl.playstation.net/a.png" }], ...o });
const txn = (p, o = {}) => ({ id: "t1", date: "2026-01-01T00:00:00Z", transactionType: "PRODUCT_PURCHASE", chargeDetails: [{ paymentMethod: "VISA", paymentDescriptionDisplay: "SECRET-CODE" }], purchaseDetails: { productPurchases: [p] }, ...o });

let passed = 0;
const test = (name, fn) => { fn(); passed++; console.log("  ✓ " + name); };

const { rows, fmtSample } = normalize([
  txn(item({ productName: "Paid game", total: 624, totalFormatted: `Rs${NB}624`, originalPrice: 2499, originalPriceFormatted: `Rs${NB}2,499` })),
  txn(item({ productName: "Monthly game", originalPrice: 4162, originalPriceFormatted: `Rs${NB}4,162` })),
  txn(item({ productName: "Starter Pack for PlayStation®Plus" })),
  txn(item({ productName: "Free to play" })),
  txn(item({ productName: "Promo", originalPrice: 100, originalPriceFormatted: `Rs${NB}100`, skuId: "EP9-PPSA9_00-PROMO-E001" })),
  txn(item({ productName: "Library PS Plus", skuId: "EP8-PPSA8_00-LIB-E001" })),
  txn(item({ skuType: "SUBSCRIPTION", productName: "PlayStation Plus Essential", total: 499, totalFormatted: `Rs${NB}499` })),
  txn(item({ skuType: "VOUCHER", productName: "Code" })),
  txn(item({ productName: "Null sku", skuType: null, skuId: null })),
  { id: "w", date: "2026-02-01T00:00:00Z", transactionType: "WALLET_FUNDING", displayOfTransactionValue: `Rs${NB}1,000`, chargeDetails: [{ rawAmount: 1000, paymentMethod: "VISA" }] },
  { id: "n", date: "2026-03-01T00:00:00Z", transactionType: null },
], [
  { productId: "EP9-PPSA9_00-PROMO", membership: "NONE", platform: "PS5" },
  { productId: "EP8-PPSA8_00-LIB", membership: "PS_PLUS", platform: "PS4" },
  { productId: "EP8-PPSA8_00-LIB", membership: "PS_PLUS", platform: "PS5" },
]);
const cat = (name) => rows.find((r) => r.name === name)?.category;

console.log("categorization");
test("paid item → purchased", () => assert.equal(cat("Paid game"), "purchased"));
test("free with store price → psplus", () => assert.equal(cat("Monthly game"), "psplus"));
test("PS Plus in name → psplus", () => assert.equal(cat("Starter Pack for PlayStation®Plus"), "psplus"));
test("free, no store price → free", () => assert.equal(cat("Free to play"), "free"));
test("library says regular entitlement → free", () => assert.equal(cat("Promo"), "free"));
test("library PS_PLUS flag → psplus, platforms merged", () => {
  assert.equal(cat("Library PS Plus"), "psplus");
  assert.equal(rows.find((r) => r.name === "Library PS Plus").platforms, "PS4 / PS5");
});
test("subscription SKU → subscription", () => assert.equal(cat("PlayStation Plus Essential"), "subscription"));
test("voucher SKU → voucher", () => assert.equal(cat("Code"), "voucher"));
test("null skuType/skuId doesn't crash", () => assert.equal(cat("Null sku"), "free"));
test("transaction without items → other", () => assert.equal(cat("Wallet funding"), "other"));
test("null transactionType gets a fallback name", () => assert.ok(rows.some((r) => r.name === "Transaction")));

console.log("privacy");
test("voucher codes / payment descriptions are never kept", () => assert.ok(!JSON.stringify(rows).includes("SECRET-CODE")));

console.log("money");
test("INR in major units", () => assert.equal(money(624, "Rs 624"), 624));
test("USD in minor units", () => assert.equal(money(5999, "$59.99"), 59.99));
test("INR lakh grouping", () => assert.equal(makeFmt(fmtSample)(1036153), `Rs${NB}10,36,153`));
test("USD formatting", () => assert.equal(makeFmt("$59.99")(1234.5), "$1,234.50"));
test("EUR formatting", () => assert.equal(makeFmt("59,99 €")(10), "10,00 €"));

console.log("export");
const csv = toDelimited([
  { ...rows[0], name: 'Has "quotes", commas' },
  { ...rows[0], name: '=HYPERLINK("http://evil")' },
  { ...rows[0], name: "+SUM(A1)" },
], ",");
test("CSV quotes are escaped", () => assert.ok(csv.includes('"Has ""quotes"", commas"')));
test("CSV formula injection is neutralized", () => {
  assert.ok(csv.includes(`"'=HYPERLINK(""http://evil"")"`));
  assert.ok(csv.includes("'+SUM(A1)"));
});
test("thumbnails use the resizing CDN", () => assert.equal(rows[0].image, "https://image.api.playstation.com/vulcan/a.png?w=112&thumb=true"));

console.log("import");
test("existing JSON exports round-trip, including nullable fields", () => {
  const exported = JSON.parse(JSON.stringify(rows));
  exported[0].originalFmt = null;
  assert.deepEqual(parseImport(JSON.stringify(exported)), exported);
});
test("empty and malformed imports have distinct outcomes", () => {
  assert.deepEqual(parseImport("[]"), []);
  assert.throws(() => parseImport("["), /invalid JSON/);
  assert.throws(() => parseImport("{}"), /Choose a JSON export/);
});
test("invalid categories, dates and prices cannot reach the order view", () => {
  for (const change of [{ category: "constructor" }, { date: "bad date" }, { paid: "10" }, { original: null }]) {
    assert.throws(() => parseImport(JSON.stringify([{ ...rows[0], ...change }])), /Order 1 is invalid/);
  }
});
test("import reads only known order fields and preserves text for safe rendering", () => {
  const name = "<img src=x>";
  const [order] = parseImport(JSON.stringify([{ ...rows[0], name, platforms: {}, unexpected: "hidden" }]));
  assert.equal(order.name, name);
  assert.equal(order.platforms, undefined);
  assert.equal(order.unexpected, undefined);
});
test("saved thumbnails load known PlayStation images over HTTPS", () => {
  for (const host of ["image.api.playstation.com", "apollo2.dl.playstation.net", "cdn.sp-int.ac.playstation.net"]) {
    const url = `https://${host}/image.png?w=112`;
    assert.equal(savedThumbnail(url), url);
    assert.equal(savedThumbnail(`http://${host}/image.png?w=112`), url);
  }
  assert.equal(savedThumbnail("http://apollo.dl.playstation.net/path/art.png?w=112"),
    "https://apollo2.dl.playstation.net/path/art.png?w=112");
  for (const url of ["", "bad URL", "data:image/svg+xml,test", "https://image.api.playstation.com.example.org/x",
    "https://user@image.api.playstation.com/x", "http://example.org/x", "https://apollo.dl.playstation.net:1234/x"]) {
    assert.equal(savedThumbnail(url), "");
  }
});

async function testSessionCache() {
  const key = "psoh_cache_v3";
  const data = { at: 123, newestId: "t1", rows: [] };
  const get = { type: "PSOH_CACHE_GET" };
  const set = { type: "PSOH_CACHE_SET", data };
  const background = fs.readFileSync(path.join(__dirname, "..", "background.js"), "utf8");

  for (const api of ["browser", "chrome"]) {
    let onMessage;
    let cached;
    let storageFails = false;
    const session = {
      async get(requestedKey) {
        assert.equal(requestedKey, key);
        if (storageFails) throw new Error("Storage unavailable");
        return { [key]: cached };
      },
      async set(values) {
        assert.deepEqual(Object.keys(values), [key]);
        if (storageFails) throw new Error("Quota exceeded");
        cached = values[key];
      },
    };
    const sender = { id: "test-extension", tab: { id: 1 }, url: "https://www.playstation.com/" };
    vm.runInNewContext(background, {
      [api]: {
        storage: { session },
        runtime: { id: sender.id, onMessage: { addListener(fn) { onMessage = fn; } } },
        action: { onClicked: { addListener() {} } },
      },
    });

    const send = (message, from = sender) => new Promise((resolve, reject) => {
      if (onMessage(message, from, resolve) !== true) reject(new Error("No cache response"));
    });
    const readEmpty = await send(get);
    const write = await send({ ...set, key: "other_key" });
    const readBack = await send(get, { ...sender, url: "https://library.playstation.com/" });
    test(`${api} cache uses one session key across both PlayStation hosts`, () => {
      assert.equal(readEmpty, null);
      assert.equal(write, true);
      assert.deepEqual(readBack, data);
    });

    test(`${api} ignores cache messages from other contexts`, () => {
      const unexpectedResponse = () => assert.fail("Unexpected cache response");
      for (const from of [
        { ...sender, url: "https://www.playstation.com.example.org/" },
        { ...sender, url: "http://www.playstation.com/" },
        { ...sender, id: "other-extension" },
        { ...sender, tab: undefined },
        { ...sender, url: undefined },
      ]) {
        assert.equal(onMessage(get, from, unexpectedResponse), undefined);
        assert.equal(onMessage(set, from, unexpectedResponse), undefined);
      }
      assert.equal(onMessage({ type: "PSOH_OPEN" }, sender, unexpectedResponse), undefined);
    });

    storageFails = true;
    const failedRead = await send(get);
    const failedWrite = await send(set);
    test(`${api} returns a cache miss on storage failures`, () => {
      assert.equal(failedRead, null);
      assert.equal(failedWrite, null);
    });
  }
}

async function testSavedHistory() {
  const key = "psoh_saved_history_v1";
  const browseUrl = "moz-extension://test/browse.html";
  const sender = { id: "test-extension", tab: { id: 1 }, url: browseUrl };
  const playstation = { ...sender, url: "https://www.playstation.com/" };
  let saved;
  let now = 300;
  const local = {
    async get(name) { assert.equal(name, key); return { [name]: saved }; },
    async set(values) { assert.deepEqual(Object.keys(values), [key]); saved = values[key]; },
    async remove(name) { assert.equal(name, key); saved = undefined; },
  };
  const background = fs.readFileSync(path.join(__dirname, "..", "background.js"), "utf8");
  function startBackground() {
    let onMessage;
    vm.runInNewContext(background, {
      Date: { now: () => now },
      browser: {
        storage: { local },
        runtime: { id: sender.id, getURL: () => browseUrl, onMessage: { addListener(fn) { onMessage = fn; } } },
        action: { onClicked: { addListener() {} } },
      },
    });
    return onMessage;
  }

  let onMessage = startBackground();
  const send = (type, properties = {}, from = sender) => new Promise((resolve, reject) => {
    if (onMessage({ type, ...properties }, from, resolve) !== true) reject(new Error("No saved-history response"));
  });
  const sync = (at, syncStartedAt = at) => send("PSOH_SAVED_SYNC", {
    data: { at, syncStartedAt, fmtSample: "$1.00", newestId: "test-id", rows },
  }, playstation);
  const get = () => send("PSOH_SAVED_GET");
  const toggle = (enabled) => send("PSOH_SAVED_TOGGLE", { enabled });

  await sync(100);
  const disabled = await get();
  await toggle(true);
  await sync(200, 190);
  await sync(220, 180);
  onMessage = startBackground();
  const restored = await get();
  test("only opted-in syncs persist and the newest sync survives a restart", () => {
    assert.equal(disabled.enabled, false);
    assert.equal(disabled.snapshot, undefined);
    assert.equal(restored.enabled, true);
    assert.equal(restored.snapshot.at, 200);
    assert.equal(restored.snapshot.newestId, undefined);
    assert.deepEqual(restored.snapshot.rows, rows);
  });

  test("only Saved orders can manage the local copy and only PlayStation can sync it", () => {
    const unexpectedResponse = () => assert.fail("Unexpected storage response");
    assert.equal(onMessage({ type: "PSOH_SAVED_GET" }, playstation, unexpectedResponse), undefined);
    assert.equal(onMessage({ type: "PSOH_SAVED_CLEAR" }, playstation, unexpectedResponse), undefined);
    assert.equal(onMessage({ type: "PSOH_SAVED_SYNC" }, sender, unexpectedResponse), undefined);
  });

  await Promise.all([send("PSOH_SAVED_CLEAR"), sync(310, 290)]);
  const cleared = await get();
  await sync(330, 320);
  const resynced = await get();
  now = 340;
  await Promise.all([toggle(false), sync(360, 350)]);
  const optedOut = await get();
  test("clearing and opting out cannot be undone by an in-flight sync", () => {
    assert.equal(cleared.enabled, true);
    assert.equal(cleared.snapshot, undefined);
    assert.equal(resynced.snapshot.at, 330);
    assert.equal(optedOut.enabled, false);
    assert.equal(optedOut.snapshot, undefined);
    assert.equal(saved, undefined);
  });
}

async function runStorageTests() {
  console.log("session cache");
  await testSessionCache();
  console.log("saved history");
  await testSavedHistory();
  console.log(`\n${passed} passed`);
}

runStorageTests().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
