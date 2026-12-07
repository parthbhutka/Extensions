// Injected on demand. Lets you hover, adjust and click elements; each click saves a display:none rule.
(() => {
  if (globalThis.__hushPicker) { globalThis.__hushPicker.start(); return; }

  const host = Hush.siteKey(location.hostname);
  const esc = (s) => CSS.escape(s);

  // ---------- selector generation ----------
  const STATE = /^(is-|has-|ng-)|^(hover|active|focus|focused|selected|open|opened|show|shown|visible|current|disabled|loading|loaded|expanded|collapsed)$/i;
  const GENERATED = /^(css|sc|jsx|emotion|svelte)-[\w-]+$/i;
  const looksRandom = (c) => /^[A-Za-z0-9]{5,}$/.test(c) && /(\d.*[A-Za-z].*\d|[A-Za-z].*\d.*[A-Za-z])/.test(c);
  const stableClass = (c) => c.length <= 48 && !STATE.test(c) && !GENERATED.test(c) && !looksRandom(c);
  const stableId = (id) => !!id && !/\d{4,}|^\d|:r/.test(id);
  const classesOf = (el) => (el.classList ? [...el.classList] : []).filter(stableClass);
  const count = (sel) => { try { return document.querySelectorAll(sel).length; } catch (_) { return -1; } };

  const safe = (sel) => {
    try {
      const n = document.querySelectorAll(sel);
      return n.length > 0 && ![...n].some((x) => x === document.body || x === document.documentElement);
    } catch (_) { return false; }
  };

  function similarSelector(el) {
    const cls = classesOf(el);
    if (cls.length) return cls.map((c) => '.' + esc(c)).join('');
    if (stableId(el.id)) return '#' + esc(el.id);
    return null;
  }

  function uniquePath(el) {
    const parts = [];
    let cur = el;
    while (cur && cur.nodeType === 1 && cur !== document.body && cur !== document.documentElement) {
      let seg;
      if (stableId(cur.id)) {
        parts.unshift('#' + esc(cur.id));
        if (count(parts.join(' > ')) === 1) return parts.join(' > ');
        cur = cur.parentElement;
        continue;
      }
      seg = cur.localName + classesOf(cur).slice(0, 3).map((c) => '.' + esc(c)).join('');
      const parent = cur.parentElement;
      if (parent) {
        let same = 0;
        try { same = parent.querySelectorAll(':scope > ' + seg).length; } catch (_) {}
        if (same > 1) seg += `:nth-child(${[...parent.children].indexOf(cur) + 1})`;
      }
      parts.unshift(seg);
      const sel = parts.join(' > ');
      if (count(sel) === 1) return sel;
      cur = parent;
    }
    return parts.length ? 'body > ' + parts.join(' > ') : el.localName;
  }

  function selectorFor(el, scope) {
    if (scope === 'similar') {
      const s = similarSelector(el);
      if (s && safe(s)) return s;
    }
    return uniquePath(el);
  }

  // ---------- UI (shadow DOM so the page can't restyle it) ----------
  const UI_CSS = `
    :host{all:initial}
    *{box-sizing:border-box;font-family:"Segoe UI Variable","Avenir Next",ui-sans-serif,system-ui,sans-serif}
    [hidden]{display:none!important}
    .box{position:fixed;pointer-events:none;outline:2px solid #15171C;background:rgba(255,216,77,.28);box-shadow:0 0 0 4px rgba(255,216,77,.55);border-radius:2px}
    .tag{position:fixed;pointer-events:none;max-width:min(560px,92vw);background:#15171C;color:#ECEDF1;font:600 12px/1.3 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;padding:5px 8px;border-radius:5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
    .tag b{color:#FFD84D;font-weight:700}
    .tag i{color:#9096A8;font-style:normal;margin-left:10px;font-family:"Segoe UI Variable","Avenir Next",ui-sans-serif,system-ui,sans-serif;font-weight:500}
    .bar{pointer-events:auto;position:fixed;left:50%;transform:translateX(-50%);bottom:18px;display:flex;align-items:center;gap:6px;padding:8px;background:#15171C;color:#ECEDF1;border-radius:12px;box-shadow:0 14px 40px rgba(0,0,0,.45),0 0 0 1px rgba(255,255,255,.08);font-size:13px;max-width:96vw}
    .bar.top{bottom:auto;top:18px}
    .brand{font-weight:800;color:#FFD84D;padding:0 8px 0 6px;letter-spacing:.01em}
    .info{min-width:170px;max-width:320px;color:#A7ADBF;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;padding:0 8px}
    .info.ok{color:#FFD84D}
    .seg{display:flex;background:#242732;border-radius:8px;padding:2px}
    button{all:unset;box-sizing:border-box;display:inline-flex;align-items:center;gap:4px;cursor:pointer;padding:6px 10px;border-radius:7px;font-size:12px;font-weight:600;color:#D5D9E6;white-space:nowrap}
    button:hover{background:#2E3240}
    button:focus-visible{outline:2px solid #FFD84D}
    .seg button.on{background:#FFD84D;color:#15171C}
    button.done{background:#FFD84D;color:#15171C}
    button.done:hover{background:#FFE37A}
    kbd{font:600 10px ui-monospace,Menlo,monospace;background:#2E3240;border-radius:4px;padding:1px 4px;color:#A7ADBF}
  `;

  const BLOCK = ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'click', 'auxclick', 'dblclick'];
  let ui, shadow, box, tag, info, bar, btnSimilar, btnSingle, btnUndo;
  let active = false, scope = 'similar', current = null, hovered = null, stack = [], session = 0, infoTimer = 0;

  const defaultInfo = () => (session ? `${session} hidden · Esc to finish` : 'Click to hide · Enter for iframes · Esc to finish');

  function say(msg, ok) {
    info.textContent = msg;
    info.classList.toggle('ok', !!ok);
    clearTimeout(infoTimer);
    infoTimer = setTimeout(() => { info.textContent = defaultInfo(); info.classList.remove('ok'); }, 2600);
  }

  function buildUI() {
    ui = document.createElement('hush-picker-ui');
    ui.style.cssText = 'all:initial;position:fixed;inset:0;z-index:2147483647;pointer-events:none;';
    shadow = ui.attachShadow({ mode: 'open' });
    shadow.innerHTML = `
      <style>${UI_CSS}</style>
      <div class="box" hidden></div>
      <div class="tag" hidden></div>
      <div class="bar">
        <span class="brand">Hush</span>
        <span class="info"></span>
        <div class="seg">
          <button data-scope="similar" class="on" title="Hide every element that shares these classes">All similar</button>
          <button data-scope="single" title="Hide only this one element">Only this</button>
        </div>
        <button id="up" title="Select parent (↑ or W)">Parent <kbd>↑</kbd></button>
        <button id="down" title="Select child (↓ or S)">Child <kbd>↓</kbd></button>
        <button id="undo" title="Undo last change (Ctrl+Z)">Undo</button>
        <button id="flip" title="Move this bar to the other edge">⇅</button>
        <button id="done" class="done">Done</button>
      </div>`;
    box = shadow.querySelector('.box');
    tag = shadow.querySelector('.tag');
    info = shadow.querySelector('.info');
    bar = shadow.querySelector('.bar');
    btnSimilar = shadow.querySelector('[data-scope=similar]');
    btnSingle = shadow.querySelector('[data-scope=single]');
    btnUndo = shadow.querySelector('#undo');
    info.textContent = defaultInfo();

    shadow.querySelectorAll('[data-scope]').forEach((b) => b.addEventListener('click', () => {
      scope = b.dataset.scope;
      btnSimilar.classList.toggle('on', scope === 'similar');
      btnSingle.classList.toggle('on', scope === 'single');
      setCurrent(current);
    }));
    shadow.querySelector('#up').addEventListener('click', parentEl);
    shadow.querySelector('#down').addEventListener('click', childEl);
    btnUndo.addEventListener('click', doUndo);
    shadow.querySelector('#flip').addEventListener('click', () => bar.classList.toggle('top'));
    shadow.querySelector('#done').addEventListener('click', stop);
    (document.body || document.documentElement).appendChild(ui);
  }

  function place(el) {
    if (!el) { box.hidden = true; tag.hidden = true; return; }
    const r = el.getBoundingClientRect();
    box.hidden = false;
    Object.assign(box.style, { left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px' });
    tag.hidden = false;
    tag.style.left = Math.max(6, Math.min(r.left, innerWidth - 240)) + 'px';
    tag.style.top = (r.top > 36 ? r.top - 32 : Math.min(r.bottom + 8, innerHeight - 30)) + 'px';
  }

  function setCurrent(el) {
    current = el;
    if (!el) { place(null); return; }
    const sel = selectorFor(el, scope);
    const n = count(sel);
    tag.replaceChildren();
    const b = document.createElement('b');
    b.textContent = sel;
    const i = document.createElement('i');
    i.textContent = n === 1 ? '1 element' : `${n} elements`;
    tag.append(b, i);
    place(el);
  }

  // ---------- interaction ----------
  const isUI = (e) => e.composedPath().includes(ui);
  const swallow = (e) => { e.preventDefault(); e.stopImmediatePropagation(); };

  function onMove(e) {
    if (isUI(e)) return;
    const t = e.target;
    if (!(t instanceof Element) || t === document.documentElement || t === document.body) {
      hovered = null; stack = []; setCurrent(null); return;
    }
    if (t === hovered) return;
    hovered = t; stack = []; setCurrent(t);
  }

  function onBlock(e) {
    if (isUI(e)) return;
    swallow(e);
    if (e.type === 'click' && e.button === 0) commit(current || e.target);
  }

  function onScroll() { if (current) place(current); }

  function parentEl() {
    const p = current && current.parentElement;
    if (p && p !== document.body && p !== document.documentElement) { stack.push(current); setCurrent(p); }
  }
  function childEl() { if (stack.length) setCurrent(stack.pop()); }

  async function commit(el) {
    if (!(el instanceof Element) || !el.isConnected) return;
    const sel = selectorFor(el, scope);
    const n = count(sel);
    hovered = null; stack = []; setCurrent(null);
    try {
      await Hush.hide(host, sel);
      session++;
      say(`Hidden ${sel}` + (n > 1 ? ` (${n} elements)` : ''), true);
    } catch (_) {
      say('Could not save. Reload the page and try again.', false);
    }
  }

  async function doUndo() {
    try { await Hush.undo(host); session = Math.max(0, session - 1); say('Undid last change', true); }
    catch (_) { say('Nothing to undo', false); }
  }

  function onKey(e) {
    const k = e.key.toLowerCase();
    const mod = e.ctrlKey || e.metaKey || e.altKey;
    if (k === 'escape') { swallow(e); stop(); }
    else if (k === 'arrowup' || (k === 'w' && !mod)) { swallow(e); parentEl(); }
    else if (k === 'arrowdown' || (k === 's' && !mod)) { swallow(e); childEl(); }
    else if (k === 'enter' && current) { swallow(e); commit(current); }
    else if ((e.ctrlKey || e.metaKey) && k === 'z') { swallow(e); doUndo(); }
  }

  function start() {
    if (active) return;
    active = true;
    buildUI();
    BLOCK.forEach((t) => window.addEventListener(t, onBlock, true));
    window.addEventListener('mousemove', onMove, true);
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', onScroll, true);
  }

  function stop() {
    if (!active) return;
    active = false;
    BLOCK.forEach((t) => window.removeEventListener(t, onBlock, true));
    window.removeEventListener('mousemove', onMove, true);
    window.removeEventListener('keydown', onKey, true);
    window.removeEventListener('scroll', onScroll, true);
    window.removeEventListener('resize', onScroll, true);
    clearTimeout(infoTimer);
    ui.remove();
    current = hovered = null; stack = [];
  }

  globalThis.__hushPicker = { start, stop };
  start();
})();
