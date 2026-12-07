importScripts('shared.js');

const isWeb = (u) => /^https?:/i.test(u || '');

async function updateBadge(tabId, url) {
  try {
    if (!isWeb(url)) { await chrome.action.setBadgeText({ tabId, text: '' }); return; }
    const host = Hush.siteKey(new URL(url).hostname);
    const d = await Hush.getSite(host);
    const n = d.enabled ? Hush.parseRules(d.css).filter((r) => r.hidden).length : 0;
    await chrome.action.setBadgeBackgroundColor({ tabId, color: '#FFD84D' });
    try { await chrome.action.setBadgeTextColor({ tabId, color: '#15171C' }); } catch (_) {}
    await chrome.action.setBadgeText({ tabId, text: n ? String(n) : '' });
  } catch (_) {}
}

async function refreshAll() {
  const tabs = await chrome.tabs.query({});
  tabs.forEach((t) => updateBadge(t.id, t.url));
}

chrome.runtime.onInstalled.addListener(refreshAll);
chrome.runtime.onStartup.addListener(refreshAll);
chrome.tabs.onUpdated.addListener((id, info, tab) => {
  if (info.status || info.url) updateBadge(id, tab.url);
});
chrome.tabs.onActivated.addListener(async ({ tabId }) => {
  try { const t = await chrome.tabs.get(tabId); updateBadge(tabId, t.url); } catch (_) {}
});
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && Object.keys(changes).some((k) => k.startsWith('site:'))) refreshAll();
});

chrome.commands.onCommand.addListener(async (cmd) => {
  if (cmd !== 'start-picker') return;
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab || !isWeb(tab.url)) return;
  try {
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['shared.js', 'content.js', 'picker.js'] });
  } catch (_) {}
});
