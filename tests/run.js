// Unit tests for the pure parts of content.js (no browser needed): node tests/run.js
const fs = require("fs");
const path = require("path");
const assert = require("assert/strict");

// Load content.js in a stub environment and expose its internal helpers.
let src = fs.readFileSync(path.join(__dirname, "..", "content.js"), "utf8");
src = src.replace("window.__PSOH_OPEN__ = open;", "window.__T = { normalize, makeFmt, toDelimited, money };");
global.window = {};
global.location = { hash: "" };
global.document = { documentElement: {}, querySelector: () => null, addEventListener() {} };
global.MutationObserver = class { observe() {} };
eval(src);
const { normalize, makeFmt, toDelimited, money } = window.__T;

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

console.log(`\n${passed} passed`);
