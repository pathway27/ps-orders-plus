const extension = globalThis.browser ?? globalThis.chrome;
const CACHE_KEY = "psoh_cache_v3";
const PLAYSTATION_PAGE = /^https:\/\/(www|library)\.playstation\.com\//;

// Keep session storage in the background, where both browsers expose it.
async function accessCache(message) {
  const session = extension.storage.session;
  if (message.type === "PSOH_CACHE_GET") return (await session.get(CACHE_KEY))[CACHE_KEY] ?? null;
  await session.set({ [CACHE_KEY]: message.data });
  return true;
}

extension.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type !== "PSOH_CACHE_GET" && message?.type !== "PSOH_CACHE_SET") return;
  if (sender.id !== extension.runtime.id || !sender.tab || !PLAYSTATION_PAGE.test(sender.url)) return;

  accessCache(message).then(sendResponse, () => sendResponse(null));
  return true; // Keep the response channel open while session storage is accessed.
});

// Toolbar icon → open the dialog in the current PlayStation tab (or open playstation.com first).
extension.action.onClicked.addListener(async (tab) => {
  if (!PLAYSTATION_PAGE.test(tab.url)) {
    await extension.tabs.create({ url: "https://www.playstation.com/#ps-orders-plus" });
    return;
  }
  await extension.tabs.sendMessage(tab.id, { type: "PSOH_OPEN" }).catch(() => {});
});
