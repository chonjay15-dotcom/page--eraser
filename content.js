(() => {
  if (globalThis.__pageEraserLoaded) return;
  globalThis.__pageEraserLoaded = true;

  const host = location.hostname.replace(/^www\./, '');
  const KEY = 'site:' + host;
  // 규칙: { id, sel, label, path(null이면 사이트 전체), unlock(스크롤 잠금 해제), modal }
  let site = { enabled: true, rules: [] };

  /* ---------- 숨기기 ---------- */
  const style = document.createElement('style');
  let modalWatcher = null;

  const activeRules = () =>
    site.enabled ? site.rules.filter(r => !r.path || r.path === location.pathname) : [];

  function render() {
    const rules = activeRules();
    let css = rules.map(r => `${r.sel}{display:none!important}`).join('\n');
    if (rules.some(r => r.unlock)) {
      css += '\nhtml{overflow:auto!important}body{overflow:visible!important}';
    }
    if (style.textContent !== css) style.textContent = css;
    if (css && !style.isConnected) document.documentElement?.append(style);

    // <dialog>는 숨겨도 뒤쪽 화면을 막고 있어서 닫아 줘야 한다.
    const needsWatch = rules.some(r => r.modal);
    if (needsWatch && !modalWatcher) {
      modalWatcher = new MutationObserver(closeModals);
      modalWatcher.observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ['open'] });
    } else if (!needsWatch && modalWatcher) {
      modalWatcher.disconnect();
      modalWatcher = null;
    }
    if (needsWatch) closeModals();
  }

  function closeModals() {
    const sels = activeRules().filter(r => r.modal).map(r => r.sel);
    for (const d of document.querySelectorAll('dialog[open]')) {
      if (sels.some(s => d.closest(s))) d.close();
    }
  }

  function save() {
    render();
    const value = { [KEY]: site };
    (site.rules.length || !site.enabled
      ? chrome.storage.local.set(value)
      : chrome.storage.local.remove(KEY)
    ).catch(() => {});
  }

  const load = value => { site = value || { enabled: true, rules: [] }; render(); };
  const ready = chrome.storage.local.get(KEY).then(d => load(d[KEY]));
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes[KEY]) load(changes[KEY].newValue);
  });
  // 페이지가 스타일을 지우거나, 새로고침 없이 주소만 바뀌는 사이트 대응
  new MutationObserver(() => { if (style.textContent && !style.isConnected) render(); })
    .observe(document, { childList: true });
  if (document.documentElement) {
    new MutationObserver(() => { if (style.textContent && !style.isConnected) render(); })
      .observe(document.documentElement, { childList: true });
  }
  window.navigation?.addEventListener('currententrychange', render);
  window.addEventListener('popstate', render);

  /* ---------- 선택자 만들기 ---------- */
  const count = sel => { try { return document.querySelectorAll(sel).length; } catch { return 0; } };

  // 자동 생성된 이름(예: css-1x9ab3, sc-bdVaJa)은 다음 방문 때 바뀌므로 쓰지 않는다.
  function stable(name) {
    if (!name || name.length > 40 || !/^-?[a-z_]/i.test(name)) return false;
    if (/\d{3,}/.test(name) || /^(css|sc|jsx|emotion|svelte)-/i.test(name)) return false;
    if (/(^|[-_])(active|open|opened|show|shown|visible|hover|focus|selected|is-[a-z]+)$/i.test(name)) return false;
    return !name.split(/[-_]+/).some(p =>
      p.length >= 5 && ((/\d/.test(p) && /[a-z]/i.test(p) && !/^[a-z]+\d{1,2}$/i.test(p)) ||
        (p.match(/[a-z][A-Z]/g) || []).length >= 3 || !/[aeiouy\d]/i.test(p)));
  }

  function segment(el) {
    const tag = CSS.escape(el.localName);
    if (stable(el.id)) return { sel: '#' + CSS.escape(el.id), named: true };
    const classes = [...el.classList].filter(stable).slice(0, 3).map(c => '.' + CSS.escape(c)).join('');
    if (classes) return { sel: tag + classes, named: true };
    for (const a of ['data-testid', 'aria-label', 'role', 'name', 'title']) {
      const v = el.getAttribute(a);
      if (v && v.length < 60 && !/\d{3,}/.test(v)) return { sel: `${tag}[${a}=${JSON.stringify(v)}]`, named: true };
    }
    return { sel: tag, named: tag.includes('-') };
  }

  // 이 요소 하나만 가리키는 선택자. weak면 다른 페이지에서 엉뚱한 것을 가릴 수 있다.
  function uniqueSelector(el) {
    let path = '', weak = false;
    for (let node = el; node && node !== document.documentElement; node = node.parentElement) {
      const seg = segment(node);
      let part = seg.sel;
      const whole = part + path;
      if (count(whole) === 1) return { sel: whole, weak: weak || (!seg.named && node === el) };
      const twins = node.parentElement ? [...node.parentElement.children].filter(c => c.matches(part)) : [];
      if (twins.length > 1) {
        const same = [...node.parentElement.children].filter(c => c.localName === node.localName);
        part += `:nth-of-type(${same.indexOf(node) + 1})`;
        weak = true;
        if (count(part + path) === 1) return { sel: part + path, weak };
      } else if (!seg.named && node === el) weak = true;
      path = ' > ' + part + path;
    }
    return { sel: 'html' + path, weak: true };
  }

  function similarSelector(el) {
    const own = segment(el);
    if (own.named && !own.sel.startsWith('#')) {
      const n = count(own.sel);
      if (n > 1) return { sel: own.sel, n };
    }
    const p = el.parentElement;
    if (!p || p === document.body) return null;
    const ps = segment(p);
    if (!ps.named) return null;
    const sel = `${ps.sel} > ${CSS.escape(el.localName)}`, n = count(sel);
    return n > 1 ? { sel, n } : null;
  }

  function describe(el) {
    const clip = t => (t = t.replace(/\s+/g, ' ').trim()).length > 26 ? t.slice(0, 26) + '…' : t;
    const text = clip(el.getAttribute('aria-label') || el.innerText?.slice(0, 200) || el.alt || el.title || '');
    if (text) return text;
    const kinds = { iframe: '광고나 삽입 화면', img: '그림', picture: '그림', svg: '그림', video: '영상', button: '버튼', dialog: '팝업' };
    return kinds[el.localName] || (el.querySelector('iframe') ? '광고나 삽입 화면' : el.querySelector('img') ? '그림 영역' : '빈 영역');
  }

  /* ---------- 고르기 화면 ---------- */
  let ui = null;

  function startPicking() {
    if (ui) return;
    const hostEl = document.createElement('div');
    for (const [k, v] of Object.entries({
      all: 'initial', display: 'block', position: 'fixed', inset: '0', width: '100%', height: '100%',
      'max-width': 'none', 'max-height': 'none', margin: '0', padding: '0', border: '0',
      background: 'none', overflow: 'hidden', 'z-index': '2147483647'
    })) hostEl.style.setProperty(k, v, 'important');
    const root = hostEl.attachShadow({ mode: 'closed' });
    root.innerHTML = `
      <style>
        *{box-sizing:border-box}
        .shield{position:absolute;inset:0;cursor:crosshair}
        .box{position:absolute;display:none;pointer-events:none;border:2px solid #e5486b;border-radius:4px;
          background:rgba(229,72,107,.16)}
        .bar{position:absolute;left:50%;bottom:20px;transform:translateX(-50%);display:flex;flex-wrap:wrap;
          align-items:center;justify-content:center;gap:8px;width:max-content;max-width:calc(100% - 24px);padding:10px 12px;
          border-radius:14px;background:#23262f;color:#fff;box-shadow:0 8px 30px rgba(0,0,0,.35);
          font:500 14px/1.4 system-ui,"Apple SD Gothic Neo","Malgun Gothic","Noto Sans KR",sans-serif}
        .bar.top{bottom:auto;top:20px}
        .msg{padding:0 6px;max-width:340px;overflow-wrap:anywhere}
        button{font:inherit;color:#fff;background:#3b404d;border:0;border-radius:9px;padding:8px 12px;cursor:pointer}
        button:hover{background:#4c5261}
        button:focus-visible{outline:2px solid #fff;outline-offset:2px}
        button[hidden]{display:none}
        .done{background:#e5486b}.done:hover{background:#f05b7d}
      </style>
      <div class="shield"></div><div class="box"></div>
      <div class="bar" role="toolbar" aria-label="방해 요소 지우개">
        <span class="msg" aria-live="polite"></span>
        <button class="undo" hidden>되돌리기</button>
        <button class="wide" hidden>더 넓게</button>
        <button class="same" hidden></button>
        <button class="move">막대 위로</button>
        <button class="done">완료</button>
      </div>`;
    const $ = c => root.querySelector('.' + c);
    ui = { hostEl, root, $, target: null, history: [], x: -1, y: -1 };
    mount();
    say('지우고 싶은 것을 클릭하세요');

    const shield = $('shield');
    shield.addEventListener('pointermove', e => { ui.x = e.clientX; ui.y = e.clientY; aim(); });
    shield.addEventListener('pointerleave', () => { ui.x = -1; aim(); });
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('scroll', aim, true);
  }

  // 클릭을 가로채 광고 창을 여는 페이지가 있어서, 고르는 동안에는 페이지보다 먼저
  // window에서 모든 누르기를 붙잡고 페이지에는 전달하지 않는다.
  const actions = {
    undo, wide: widen, same: eraseSimilar, done: stopPicking,
    // 막대에 가려진 것도 고를 수 있게 위아래로 옮긴다.
    move: () => { ui.$('move').textContent = ui.$('bar').classList.toggle('top') ? '막대 아래로' : '막대 위로'; }
  };
  function onPress(e) {
    if (!ui || !e.isTrusted) return;
    if (!e.type.startsWith('touch')) e.preventDefault();
    e.stopImmediatePropagation();
    if (e.type !== 'click') return;
    const byKey = e.detail === 0 && e.pointerType !== 'touch' && ui.root.activeElement;
    const hit = byKey || ui.root.elementFromPoint(e.clientX, e.clientY);
    const button = hit?.closest?.('button');
    if (button) return actions[button.className]();
    if (hit?.closest?.('.bar')) return;
    ui.x = e.clientX; ui.y = e.clientY;
    aim();
    if (ui.target) erase(ui.target);
  }
  for (const t of ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'click', 'auxclick', 'dblclick', 'touchstart', 'touchend']) {
    window.addEventListener(t, onPress, { capture: true, passive: false });
  }

  function mount() {
    // 열린 모달 대화상자 밖은 클릭이 막히므로 그 안에 붙인다.
    const modals = document.querySelectorAll('dialog:modal');
    (modals[modals.length - 1] || document.documentElement).append(ui.hostEl);
    try { ui.hostEl.popover = 'manual'; ui.hostEl.showPopover(); } catch { /* 지원하지 않아도 z-index로 보인다 */ }
  }

  function stopPicking() {
    if (!ui) return;
    window.removeEventListener('keydown', onKey, true);
    window.removeEventListener('scroll', aim, true);
    ui.hostEl.remove();
    ui = null;
  }

  function onKey(e) {
    const undoKey = (e.ctrlKey || e.metaKey) && e.code === 'KeyZ';
    if (e.key !== 'Escape' && !undoKey) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    undoKey ? undo() : stopPicking();
  }

  const say = text => { ui.$('msg').textContent = text; };
  const forbidden = el => !el || el === document.documentElement || el === document.body;

  // 겉모습이 같은 감싸는 틀까지 올라가야 지운 자리에 빈칸이 남지 않는다.
  function outer(el) {
    for (;;) {
      const p = el.parentElement;
      if (forbidden(p)) return el;
      const a = el.getBoundingClientRect(), b = p.getBoundingClientRect();
      if (Math.abs(a.width - b.width) > 4 || Math.abs(a.height - b.height) > 4) return el;
      el = p;
    }
  }

  function aim() {
    if (!ui) return;
    let el = null;
    if (ui.x >= 0) el = document.elementsFromPoint(ui.x, ui.y).find(n => n !== ui.hostEl && !forbidden(n));
    if (el?.closest('svg')) el = el.closest('svg');
    ui.target = el ? outer(el) : null;
    const box = ui.$('box');
    if (!ui.target) { box.style.display = 'none'; return; }
    const r = ui.target.getBoundingClientRect();
    Object.assign(box.style, { display: 'block', left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px' });
  }

  function makeRule(el, sel, weak) {
    let fixed = false;
    for (let n = el; n && n !== document.documentElement; n = n.parentElement) {
      if (getComputedStyle(n).position === 'fixed') { fixed = true; break; }
    }
    const locked = [document.documentElement, document.body].some(n => /hidden|clip/.test(getComputedStyle(n).overflowY));
    return {
      id: crypto.randomUUID(), sel, label: describe(el),
      path: weak ? location.pathname : null,
      unlock: fixed && locked,
      modal: !!(el.closest('dialog') || el.querySelector('dialog[open]'))
    };
  }

  function add(rule, el) {
    site = { enabled: true, rules: [...site.rules.filter(r => r.sel !== rule.sel || r.path !== rule.path), rule] };
    ui.history.push({ rule, el });
    commit();
  }

  function commit() {
    save();
    if (!ui.hostEl.isConnected || !ui.hostEl.getClientRects().length) mount();
    const last = ui.history.at(-1);
    ui.$('undo').hidden = !last;
    ui.$('wide').hidden = !last || forbidden(last.el.parentElement);
    const sim = last && !last.similar ? similarSelector(last.el) : null;
    ui.$('same').hidden = !sim;
    if (sim) ui.$('same').textContent = `비슷한 것 모두 (${sim.n}개)`;
    aim();
  }

  function erase(el) {
    const { sel, weak } = uniqueSelector(el);
    add(makeRule(el, sel, weak), el);
    say('지웠어요. 계속 클릭해도 돼요');
  }

  function dropLast() {
    const last = ui.history.pop();
    if (last) site = { ...site, rules: site.rules.filter(r => r.id !== last.rule.id) };
    return last;
  }

  function undo() {
    if (!dropLast()) return;
    commit();
    say('되돌렸어요');
  }

  function widen() {
    const last = ui.history.at(-1);
    if (!last || forbidden(last.el.parentElement)) return;
    dropLast();
    render(); // 크기를 재려면 잠시 다시 보여야 한다.
    erase(outer(last.el.parentElement));
    say('한 단계 더 넓게 지웠어요');
  }

  function eraseSimilar() {
    const last = ui.history.at(-1);
    const sim = last && similarSelector(last.el);
    if (!sim) return;
    dropLast();
    render();
    add(makeRule(last.el, sim.sel, false), last.el);
    ui.history.at(-1).similar = true;
    ui.$('same').hidden = true;
    say(`비슷한 것 ${sim.n}개를 지웠어요`);
  }

  /* ---------- 팝업과 통신 ---------- */
  chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
    if (msg.type === 'info') reply({ host, key: KEY, path: location.pathname });
    if (msg.type === 'pick') { ready.then(startPicking); reply({ ok: true }); }
  });
})();
