// Runs on every page at document_start: applies this domain's CSS and answers popup requests.
(() => {
  if (globalThis.__hushContent) return;
  globalThis.__hushContent = true;

  const host = Hush.siteKey(location.hostname);
  let data = { css: '', enabled: true };
  let peek = false;
  let sheet = null;
  let styleEl = null;

  function setSheet(css) {
    // Constructed stylesheets ignore the page's CSP; fall back to a <style> tag if unavailable.
    try {
      if (!sheet) sheet = new CSSStyleSheet();
      sheet.replaceSync(css);
      if (!document.adoptedStyleSheets.includes(sheet)) {
        document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
      }
      if (styleEl) { styleEl.remove(); styleEl = null; }
      return;
    } catch (_) { /* fall through */ }
    if (!styleEl) {
      styleEl = document.createElement('style');
      styleEl.id = '__hush-style';
      (document.head || document.documentElement).appendChild(styleEl);
    }
    styleEl.textContent = css;
  }

  function render() {
    let css = '';
    if (data.enabled) {
      if (peek) {
        // "Reveal": show what is hidden, outlined, instead of hiding it.
        css = Hush.parseRules(data.css)
          .filter((r) => r.hidden)
          .map((r) => `${r.selector}{outline:2px dashed #ff3b6b !important;outline-offset:-2px !important;background-image:linear-gradient(rgba(255,216,77,.28),rgba(255,216,77,.28)) !important;}`)
          .join('\n');
      } else {
        css = data.css;
      }
    }
    setSheet(css);
  }

  Hush.getSite(host).then((d) => { data = d; render(); });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local' || !changes['site:' + host]) return;
    const nv = changes['site:' + host].newValue;
    data = { css: '', enabled: true, ...(nv || {}) };
    render();
  });

  chrome.runtime.onMessage.addListener((msg, _sender, send) => {
    if (!msg || typeof msg.type !== 'string') return;
    if (msg.type === 'hush:ping') send({ ok: true, peek });
    else if (msg.type === 'hush:peek') { peek = !!msg.on; render(); send({ peek }); }
    else if (msg.type === 'hush:counts') {
      send({
        counts: (msg.selectors || []).map((s) => {
          try { return document.querySelectorAll(s).length; } catch (_) { return -1; }
        }),
      });
    }
  });
})();
