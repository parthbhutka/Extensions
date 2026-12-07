// Shared storage + CSS-rule helpers. Loaded by the popup, content script, picker and service worker.
(() => {
  if (globalThis.Hush) return;

  const PREFIX = 'site:';
  const MAX_HISTORY = 50;

  // One rule set per domain. "www." is ignored so www.example.com and example.com share rules.
  const siteKey = (hostname) => String(hostname || '').toLowerCase().replace(/^www\./, '');
  const key = (host) => PREFIX + host;
  const blank = () => ({ css: '', enabled: true, history: [], future: [] });

  async function getSite(host) {
    const r = await chrome.storage.local.get(key(host));
    return { ...blank(), ...(r[key(host)] || {}) };
  }

  async function saveSite(host, d) {
    const clean = {
      css: d.css || '',
      enabled: d.enabled !== false,
      history: (d.history || []).slice(-MAX_HISTORY),
      future: (d.future || []).slice(-MAX_HISTORY),
      updated: Date.now(),
    };
    const empty = !clean.css.trim() && !clean.history.length && !clean.future.length && clean.enabled;
    if (empty) await chrome.storage.local.remove(key(host));
    else await chrome.storage.local.set({ [key(host)]: clean });
    return clean;
  }

  // Flat "selector { declarations }" blocks. Good enough for the CSS this extension writes.
  function parseRules(css) {
    const out = [];
    const re = /([^{}]*)\{([^{}]*)\}/g;
    let m;
    while ((m = re.exec(css))) {
      const lead = (m[1].match(/^(?:\s*\/\*[\s\S]*?\*\/)*\s*/) || [''])[0].length;
      const selector = m[1].slice(lead).trim();
      if (!selector || selector.startsWith('@')) continue;
      out.push({
        selector,
        hidden: /(?:^|[;\s])display\s*:\s*none\b/i.test(m[2]),
        start: m.index + lead,
        end: m.index + m[0].length,
      });
    }
    return out;
  }

  const sliceOut = (css, r) => css.slice(0, r.start) + css.slice(r.end);
  const tidy = (s) => {
    const t = s.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').replace(/^\s+/, '').trimEnd();
    return t ? t + '\n' : '';
  };

  // Change the CSS and remember the previous version for undo.
  async function mutate(host, fn) {
    const d = await getSite(host);
    const next = fn(d.css);
    if (next === d.css) return d;
    d.history = [...d.history, d.css].slice(-MAX_HISTORY);
    d.future = [];
    d.css = next;
    return saveSite(host, d);
  }

  const hide = (host, selector) =>
    mutate(host, (css) => {
      if (parseRules(css).some((r) => r.hidden && r.selector === selector)) return css;
      const base = css.trimEnd();
      return (base ? base + '\n\n' : '') + `${selector} { display: none !important; }\n`;
    });

  const unhide = (host, selector) =>
    mutate(host, (css) => {
      const hits = parseRules(css).filter((r) => r.hidden && r.selector === selector).reverse();
      if (!hits.length) return css;
      let out = css;
      for (const r of hits) out = sliceOut(out, r);
      return tidy(out);
    });

  const reset = (host) => mutate(host, () => '');

  async function undo(host) {
    const d = await getSite(host);
    if (!d.history.length) return d;
    d.future = [...d.future, d.css];
    d.css = d.history[d.history.length - 1];
    d.history = d.history.slice(0, -1);
    return saveSite(host, d);
  }

  async function redo(host) {
    const d = await getSite(host);
    if (!d.future.length) return d;
    d.history = [...d.history, d.css];
    d.css = d.future[d.future.length - 1];
    d.future = d.future.slice(0, -1);
    return saveSite(host, d);
  }

  // Editor autosave: write the text without touching history, then commit one undo step on blur.
  async function setCss(host, css) {
    const d = await getSite(host);
    d.css = css;
    return saveSite(host, d);
  }

  async function commitHistory(host, base) {
    const d = await getSite(host);
    if (base === d.css || d.history[d.history.length - 1] === base) return d;
    d.history = [...d.history, base];
    d.future = [];
    return saveSite(host, d);
  }

  async function setEnabled(host, on) {
    const d = await getSite(host);
    d.enabled = !!on;
    return saveSite(host, d);
  }

  async function listSites() {
    const all = await chrome.storage.local.get(null);
    return Object.entries(all)
      .filter(([k]) => k.startsWith(PREFIX))
      .map(([k, v]) => ({
        host: k.slice(PREFIX.length),
        css: v.css || '',
        enabled: v.enabled !== false,
        count: parseRules(v.css || '').filter((r) => r.hidden).length,
        updated: v.updated || 0,
      }))
      .filter((s) => s.css.trim())
      .sort((a, b) => b.updated - a.updated);
  }

  const deleteSite = (host) => chrome.storage.local.remove(key(host));

  async function exportAll() {
    const sites = {};
    for (const s of await listSites()) sites[s.host] = { css: s.css, enabled: s.enabled };
    return { app: 'hush', version: 1, sites };
  }

  async function importAll(obj) {
    const sites = obj && obj.sites;
    if (!sites || typeof sites !== 'object') throw new Error('Not a Hush backup file');
    let n = 0;
    for (const [host, v] of Object.entries(sites)) {
      if (!v || typeof v.css !== 'string') continue;
      const h = siteKey(host);
      const d = await getSite(h);
      if (d.css !== v.css) d.history = [...d.history, d.css];
      d.css = v.css;
      d.enabled = v.enabled !== false;
      d.future = [];
      await saveSite(h, d);
      n++;
    }
    return n;
  }

  globalThis.Hush = {
    siteKey, getSite, saveSite, parseRules, hide, unhide, reset, undo, redo,
    setCss, commitHistory, setEnabled, listSites, deleteSite, exportAll, importAll,
  };
})();
