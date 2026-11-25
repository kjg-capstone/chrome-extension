/** service worker: 모델 파일 읽기, 탭별 배지 표시 */
import type { RuntimeMessage, StatusReport } from './shared/protocol.js';

const BADGE: Record<StatusReport['state'], { text: string; color: string }> = {
  protecting: { text: 'ON', color: '#1a7f37' },
  starting: { text: '…', color: '#6e7781' },
  late: { text: '!', color: '#bf8700' },
  unsupported: { text: '×', color: '#6e7781' },
  error: { text: 'ERR', color: '#cf222e' },
  off: { text: '', color: '#6e7781' },
};

let modelCache: string | null | undefined;
async function readModel(): Promise<string | null> {
  if (modelCache !== undefined) return modelCache;
  try {
    const res = await fetch(chrome.runtime.getURL('models/model.json'));
    modelCache = res.ok ? await res.text() : null;
  } catch {
    modelCache = null;
  }
  return modelCache;
}

chrome.runtime.onMessage.addListener((msg: RuntimeMessage, sender, reply) => {
  if (msg.type === 'get-model') {
    void readModel().then(reply);
    return true; // 비동기 응답
  }
  if (msg.type === 'status' && sender.tab?.id !== undefined) {
    const b = BADGE[msg.status.state] ?? BADGE.error;
    const tabId = sender.tab.id;
    void chrome.action.setBadgeText({ tabId, text: msg.status.active ? '■' : b.text });
    void chrome.action.setBadgeBackgroundColor({ tabId, color: msg.status.active ? '#8250df' : b.color });
  }
  return false;
});
