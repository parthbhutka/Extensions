const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];

const EYE = '<svg viewBox="0 0 24 24"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>';

let tab = null;
let host = '';
let data = { css: '', enabled: true, history: [], future: [] };
let peek = false;
let editBase = null;
let saveTimer = 0;
let renderToken = 0;
let toastTimer = 0;

const isWeb = (u) => /^https?:/i.test(u || '');

function toast(msg, bad) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.toggle('bad', !!bad);
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 2000);
}

async function send(msg) {
  try { return await chrome.tabs.sendMessage(tab.id, msg); } catch (_) { return null; }
}

// Click once to arm, click again within 2.5s to confirm.
function armed(btn, run) {
  const label = btn.querySelector('span');
  if (btn._t) {
    clearTimeout(btn._t); btn._t = null;
    btn.classList.remove('armed'); label.textContent = btn._label;
    run();
    return;
  }
  btn._label = label.textContent;
  label.textContent = 'Sure?';
  btn.classList.add('armed');
  btn._t = setTimeout(() => {
    btn._t = null; btn.classList.remove('armed'); label.textContent = btn._label;
  }, 2500);
}

function colorize(sel) {
  const code = document.createElement('code');
  code.className = 'sel';
  for (const m of sel.matchAll(/([.#][^\s.#>+~,\[:]+)|(\[[^\]]*\])|([^.#\[]+|.)/g)) {
    const span = document.createElement('span');
    if (m[1]) span.className = m[1][0] === '.' ? 't-class' : 't-id';
    else if (m[2]) span.className = 't-attr';
    span.textContent = m[0];
    code.append(span);
  }
  return code;
}

// ---------- rendering ----------
function render(keepEditor) {
  const hue = [...host].reduce((a, c) => a + c.charCodeAt(0), 0) % 360;
  $('#domain').textContent = host || 'Hush';
  $('#avatar').textContent = host ? host[0].toUpperCase() : '·';
  $('#avatar').style.background = host ? `hsl(${hue} 55% 38%)` : '';
  $('#avatar').style.color = '#fff';
  $('#enabled').checked = data.enabled;
  document.body.classList.toggle('off', !data.enabled);

  const rules = Hush.parseRules(data.css).filter((r) => r.hidden);
  $('#count-hidden').textContent = rules.length;
  renderHidden(rules);

  $('#filename').textContent = `hush-${host}.css`;
  $('#filename').title = `hush-${host}.css`;
  if (!keepEditor) $('#cssEditor').value = data.css;

  $('#undo').disabled = !data.history.length;
  $('#redo').disabled = !data.future.length;
  $('#reset').disabled = !data.css.trim();
  $('#peek').classList.toggle('on', peek);
  renderSites();
}

async function renderHidden(rules) {
  const list = $('#rules');
  list.replaceChildren();
  $('#empty').hidden = rules.length > 0;
  const metas = rules.map((r) => {
    const li = document.createElement('li');
    li.className = 'rule';
    const main = document.createElement('div');
    main.className = 'rule-main';
    const meta = document.createElement('div');
    meta.className = 'meta';
    meta.textContent = 'checking…';
    main.append(colorize(r.selector), meta);
    const btn = document.createElement('button');
    btn.className = 'icon-btn';
    btn.title = 'Stop hiding this';
    btn.innerHTML = EYE + '<span>Restore</span>';
    btn.addEventListener('click', async () => {
      data = await Hush.unhide(host, r.selector);
      render();
      toast('Restored');
    });
    li.append(main, btn);
    list.append(li);
    return meta;
  });
  if (!rules.length) return;

  const token = ++renderToken;
  const res = await send({ type: 'hush:counts', selectors: rules.map((r) => r.selector) });
  if (token !== renderToken) return;
  metas.forEach((meta, i) => {
    const n = res && res.counts ? res.counts[i] : null;
    meta.className = 'meta';
    if (n == null) meta.textContent = 'Reload the page to check';
    else if (n < 0) { meta.textContent = 'Invalid selector'; meta.classList.add('bad'); }
    else if (n === 0) meta.textContent = 'Not on this page';
    else { meta.textContent = n === 1 ? '1 element hidden here' : `${n} elements hidden here`; meta.classList.add('live'); }
  });
}

async function renderSites() {
  const sites = await Hush.listSites();
  const list = $('#sites');
  list.replaceChildren();
  $('#noSites').hidden = sites.length > 0;
  for (const s of sites) {
    const li = document.createElement('li');
    li.className = 'rule';
    const name = document.createElement('div');
    name.className = 'site-name';
    name.textContent = s.host;
    if (s.host === host) {
      const p = document.createElement('span');
      p.className = 'pill';
      p.textContent = 'this site';
      name.append(p);
    }
    const meta = document.createElement('div');
    meta.className = 'meta';
    meta.textContent = `${s.count} hidden${s.enabled ? '' : ' · paused'}`;
    const main = document.createElement('div');
    main.className = 'rule-main';
    main.append(name, meta);
    const del = document.createElement('button');
    del.className = 'icon-btn';
    del.innerHTML = '<span>Remove</span>';
    del.addEventListener('click', () => armed(del, async () => {
      await Hush.deleteSite(s.host);
      if (s.host === host) data = await Hush.getSite(host);
      render();
      toast(`Cleared ${s.host}`);
    }));
    li.append(main, del);
    list.append(li);
  }
}

function setTab(name) {
  $$('.tabs button').forEach((b) => b.classList.toggle('on', b.dataset.tab === name));
  ['hidden', 'css', 'sites'].forEach((n) => { $('#tab-' + n).hidden = n !== name; });
}

// ---------- actions ----------
async function addManual() {
  const input = $('#addSel');
  const v = input.value.trim();
  if (!v) return;
  let sel = v;
  try { document.createDocumentFragment().querySelector(v); } catch (_) { toast('That is not a valid selector', true); return; }
  if (/^[\w-]+$/.test(v)) {
    // A bare word is a class, unless the page only has a tag of that name.
    const res = await send({ type: 'hush:counts', selectors: ['.' + CSS.escape(v), v] });
    const [asClass, asTag] = (res && res.counts) || [0, 0];
    sel = asClass > 0 || asTag <= 0 ? '.' + CSS.escape(v) : v;
  }
  data = await Hush.hide(host, sel);
  input.value = '';
  render();
  toast(`Hiding ${sel}`);
}

function bind() {
  $$('.tabs button').forEach((b) => b.addEventListener('click', () => setTab(b.dataset.tab)));

  $('#enabled').addEventListener('change', async (e) => {
    data = await Hush.setEnabled(host, e.target.checked);
    render(true);
    toast(e.target.checked ? 'Rules on' : 'Rules paused');
  });

  $('#pick').addEventListener('click', async () => {
    try {
      await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['shared.js', 'content.js', 'picker.js'] });
      window.close();
    } catch (_) {
      toast("Hush can't run on this page", true);
    }
  });

  $('#undo').addEventListener('click', async () => { data = await Hush.undo(host); render(); toast('Undone'); });
  $('#redo').addEventListener('click', async () => { data = await Hush.redo(host); render(); toast('Redone'); });
  $('#peek').addEventListener('click', async () => {
    const r = await send({ type: 'hush:peek', on: !peek });
    if (!r) { toast('Reload the page first', true); return; }
    peek = r.peek;
    render(true);
    toast(peek ? 'Showing hidden elements' : 'Hidden again');
  });
  $('#reset').addEventListener('click', (e) => armed(e.currentTarget, async () => {
    data = await Hush.reset(host);
    render();
    toast('Reset. Undo brings it back');
  }));

  $('#addBtn').addEventListener('click', addManual);
  $('#addSel').addEventListener('keydown', (e) => { if (e.key === 'Enter') addManual(); });

  const editor = $('#cssEditor');
  editor.addEventListener('focus', () => { editBase = data.css; });
  editor.addEventListener('input', () => {
    $('#saved').textContent = 'Saving…';
    clearTimeout(saveTimer);
    saveTimer = setTimeout(async () => {
      data = await Hush.setCss(host, editor.value);
      $('#saved').textContent = 'Saved';
      const rules = Hush.parseRules(data.css).filter((r) => r.hidden);
      $('#count-hidden').textContent = rules.length;
      renderHidden(rules);
      $('#reset').disabled = !data.css.trim();
    }, 400);
  });
  editor.addEventListener('blur', async () => {
    clearTimeout(saveTimer);
    if (editor.value !== data.css) data = await Hush.setCss(host, editor.value);
    if (editBase !== null) data = await Hush.commitHistory(host, editBase);
    editBase = null;
    render(true);
  });

  $('#copy').addEventListener('click', async () => {
    try { await navigator.clipboard.writeText($('#cssEditor').value); toast('CSS copied'); }
    catch (_) { toast('Copy failed', true); }
  });
  const download = (name, text, type) => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type }));
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  $('#download').addEventListener('click', () => download(`hush-${host}.css`, $('#cssEditor').value, 'text/css'));
  $('#export').addEventListener('click', async () => {
    download('hush-backup.json', JSON.stringify(await Hush.exportAll(), null, 2), 'application/json');
  });
  $('#importBtn').addEventListener('click', () => $('#importFile').click());
  $('#importFile').addEventListener('change', async (e) => {
    const f = e.target.files[0];
    if (!f) return;
    try {
      const n = await Hush.importAll(JSON.parse(await f.text()));
      if (host) data = await Hush.getSite(host);
      render();
      toast(`Imported ${n} site${n === 1 ? '' : 's'}`);
    } catch (err) { toast(err.message || 'Import failed', true); }
    e.target.value = '';
  });
}

async function init() {
  [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  bind();

  if (!tab || !isWeb(tab.url)) {
    document.body.classList.add('no-site');
    $('#sub').textContent = 'No site open';
    setTab('sites');
    renderSites();
    return;
  }

  host = Hush.siteKey(new URL(tab.url).hostname);
  try { await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['shared.js', 'content.js'] }); } catch (_) {}
  const pong = await send({ type: 'hush:ping' });
  peek = !!(pong && pong.peek);
  data = await Hush.getSite(host);
  render();

  chrome.storage.onChanged.addListener(async (changes, area) => {
    if (area !== 'local') return;
    if (changes['site:' + host]) {
      data = await Hush.getSite(host);
      render(document.activeElement === $('#cssEditor'));
    } else renderSites();
  });
}

init();
