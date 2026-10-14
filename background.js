// Let the content script use in-memory session storage (cleared when the browser closes).
const allowSession = () => chrome.storage.session.setAccessLevel({ accessLevel: "TRUSTED_AND_UNTRUSTED_CONTEXTS" });
chrome.runtime.onInstalled.addListener(allowSession);
chrome.runtime.onStartup.addListener(allowSession);
allowSession();

// Toolbar icon → open the dialog in the current PlayStation tab (or open playstation.com first).
chrome.action.onClicked.addListener(async (tab) => {
  const ok = tab.url && /^https:\/\/(www|library)\.playstation\.com\//.test(tab.url);
  if (!ok) {
    await chrome.tabs.create({ url: "https://www.playstation.com/#ps-orders-plus" });
    return;
  }
  chrome.tabs.sendMessage(tab.id, { type: "PSOH_OPEN" }).catch(() => {});
});
