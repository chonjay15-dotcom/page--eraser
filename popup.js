const $ = id => document.getElementById(id);
let tab, key, path;

const read = async () => (await chrome.storage.local.get(key))[key] || { enabled: true, rules: [] };

async function change(edit) {
  const site = await read();
  edit(site);
  if (site.rules.length || !site.enabled) await chrome.storage.local.set({ [key]: site });
  else await chrome.storage.local.remove(key);
  draw(site);
}

function draw(site) {
  $('enabled').checked = site.enabled;
  $('main').classList.toggle('off', !site.enabled);
  $('empty').hidden = site.rules.length > 0;
  $('reset').hidden = site.rules.length < 2;
  $('list').replaceChildren(...[...site.rules].reverse().map(rule => {
    const li = document.createElement('li');
    const name = document.createElement('span');
    name.className = 'name';
    name.textContent = rule.label;
    name.title = rule.label;

    const scope = document.createElement('select');
    scope.setAttribute('aria-label', '숨길 범위');
    scope.append(new Option('사이트 전체', 'site'), new Option('한 페이지만', 'page'));
    scope.value = rule.path ? 'page' : 'site';
    scope.addEventListener('change', () => change(s => {
      const r = s.rules.find(x => x.id === rule.id);
      if (r) r.path = scope.value === 'page' ? path : null;
    }));

    const undo = document.createElement('button');
    undo.textContent = '되돌리기';
    undo.addEventListener('click', () => change(s => { s.rules = s.rules.filter(x => x.id !== rule.id); }));
    li.append(name, scope, undo);
    return li;
  }));
}

async function connect() {
  const ask = () => chrome.tabs.sendMessage(tab.id, { type: 'info' });
  try { return await ask(); } catch { /* 설치 전에 열려 있던 탭 */ }
  await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['content.js'] });
  return ask();
}

$('pick').addEventListener('click', async () => {
  await chrome.tabs.sendMessage(tab.id, { type: 'pick' });
  window.close();
});
$('enabled').addEventListener('change', e => change(s => { s.enabled = e.target.checked; }));
$('reset').addEventListener('click', () => change(s => { s.rules = []; }));

(async () => {
  try {
    [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    const info = await connect();
    key = info.key;
    path = info.path;
    $('host').textContent = info.host;
    $('enabledWrap').hidden = $('main').hidden = false;
    draw(await read());
  } catch {
    $('blocked').hidden = false;
  }
})();
