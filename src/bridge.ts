/**
 * ISOLATED world content script. chrome.* API를 쓸 수 있는 쪽.
 * - 설정(chrome.storage) → MAIN world로 전달
 * - 모델 파일(background가 읽음) → MAIN world로 전달
 * - MAIN world 상태 → background(배지)·popup으로 전달
 * 영상·소리 데이터는 다루지 않는다.
 */
import { DEFAULT_SETTINGS, EVENTS, type RuntimeMessage, type Settings, type StatusReport } from './shared/protocol.js';

let lastStatus: StatusReport | null = null;
const toMain = (name: string, detail: string) => window.dispatchEvent(new CustomEvent(name, { detail }));

async function sendSettings(): Promise<void> {
  const stored = (await chrome.storage.local.get('settings')).settings as Partial<Settings> | undefined;
  toMain(EVENTS.settings, JSON.stringify({ ...DEFAULT_SETTINGS, ...stored }));
}

async function sendModel(): Promise<void> {
  try {
    const text = (await chrome.runtime.sendMessage({ type: 'get-model' } satisfies RuntimeMessage)) as string | null;
    toMain(EVENTS.model, text ?? '');
  } catch {
    toMain(EVENTS.model, '');
  }
}

window.addEventListener(EVENTS.status, (e) => {
  try {
    lastStatus = JSON.parse((e as CustomEvent<string>).detail) as StatusReport;
    chrome.runtime.sendMessage({ type: 'status', status: lastStatus } satisfies RuntimeMessage).catch(() => {});
  } catch {
    /* 무시 */
  }
});

chrome.storage.onChanged.addListener((changes) => {
  if (changes.settings) void sendSettings();
});

chrome.runtime.onMessage.addListener((msg: RuntimeMessage, _sender, reply) => {
  if (msg.type === 'get-status') reply(lastStatus);
  else if (msg.type === 'command') toMain(EVENTS.command, msg.command);
  return false;
});

void sendSettings();
void sendModel();
