const extension = globalThis.browser ?? globalThis.chrome;
const CACHE_KEY = "psoh_cache_v3";
const SAVED_KEY = "psoh_saved_history_v1";
const PLAYSTATION_PAGE = /^https:\/\/(www|library)\.playstation\.com\//;
let savedQueue = Promise.resolve();

// Keep session storage in the background, where both browsers expose it.
async function accessCache(message) {
  const session = extension.storage.session;
  if (message.type === "PSOH_CACHE_GET") return (await session.get(CACHE_KEY))[CACHE_KEY] ?? null;
  await session.set({ [CACHE_KEY]: message.data });
  return true;
}

async function accessSavedHistory(message) {
  const local = extension.storage.local;
  const { [SAVED_KEY]: saved } = await local.get(SAVED_KEY);
  switch (message.type) {
    case "PSOH_SAVED_GET":
      return saved ?? { enabled: false };
    case "PSOH_SAVED_TOGGLE":
      if (!message.enabled) await local.remove(SAVED_KEY);
      else if (!saved?.enabled) await local.set({ [SAVED_KEY]: { enabled: true } });
      break;
    case "PSOH_SAVED_CLEAR":
      if (saved?.enabled) await local.set({ [SAVED_KEY]: { enabled: true, clearedAt: Date.now() } });
      break;
    case "PSOH_SAVED_SYNC": {
      const { at, fmtSample, rows, syncStartedAt = at } = message.data;
      if (saved?.enabled && syncStartedAt > (saved.clearedAt ?? 0) && syncStartedAt > (saved.syncStartedAt ?? 0)) {
        await local.set({ [SAVED_KEY]: { ...saved, syncStartedAt, snapshot: { at, fmtSample, rows } } });
      }
      break;
    }
  }
  return true;
}

function queueSavedHistory(message) {
  // Serialize reads and writes so a sync cannot undo a clear or opt-out in flight.
  const result = savedQueue.then(() => accessSavedHistory(message));
  savedQueue = result.catch(() => {});
  return result;
}

extension.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (sender.id !== extension.runtime.id || !sender.tab) return;
  const type = message?.type;
  let result;
  if (PLAYSTATION_PAGE.test(sender.url)) {
    if (type === "PSOH_BROWSE") {
      openBrowseTab().catch(() => {});
      return;
    }
    if (type === "PSOH_CACHE_GET" || type === "PSOH_CACHE_SET") result = accessCache(message);
    if (type === "PSOH_SAVED_SYNC") result = queueSavedHistory(message);
  } else if (["PSOH_SAVED_GET", "PSOH_SAVED_TOGGLE", "PSOH_SAVED_CLEAR"].includes(type) &&
      sender.url === extension.runtime.getURL("browse.html")) {
    result = queueSavedHistory(message);
  }

  if (!result) return;
  result.then(sendResponse, () => sendResponse(null));
  return true; // Keep the response channel open while session storage is accessed.
});

function openBrowseTab() {
  return extension.tabs.create({ url: extension.runtime.getURL("browse.html") });
}

// The toolbar opens live orders on PlayStation and saved orders elsewhere.
extension.action.onClicked.addListener(async (tab) => {
  if (!PLAYSTATION_PAGE.test(tab.url)) {
    await openBrowseTab();
    return;
  }
  await extension.tabs.sendMessage(tab.id, { type: "PSOH_OPEN" }).catch(() => {});
});
