// 단축키(Alt+Shift+X)를 누르면 현재 탭에서 고르기를 시작한다.
chrome.commands.onCommand.addListener(async (command, tab) => {
  if (command !== 'start-picking' || !tab?.id) return;
  const start = () => chrome.tabs.sendMessage(tab.id, { type: 'pick' });
  try {
    await start();
  } catch {
    // 설치 전에 열려 있던 탭이면 스크립트를 넣고 다시 시도한다.
    try {
      await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['content.js'] });
      await start();
    } catch { /* chrome:// 같은 페이지에서는 쓸 수 없다. */ }
  }
});
