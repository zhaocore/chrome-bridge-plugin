import './style.css';
import { DEFAULT_WS_URL } from '../background/protocol';

const statusEl = document.querySelector<HTMLParagraphElement>('#status')!;
const detailEl = document.querySelector<HTMLPreElement>('#detail')!;
const urlInput = document.querySelector<HTMLInputElement>('#server-url')!;
const testButton = document.querySelector<HTMLButtonElement>('#test')!;
const connectButton = document.querySelector<HTMLButtonElement>('#connect')!;
const disconnectButton = document.querySelector<HTMLButtonElement>('#disconnect')!;

if (!statusEl || !detailEl || !urlInput || !testButton || !connectButton || !disconnectButton) {
  throw new Error('Popup DOM is incomplete.');
}

type StatusResponse = {
  connected?: boolean;
  serverUrl?: string;
  error?: string;
};

type TestResponse = {
  ok?: boolean;
  reason?: string;
  error?: string;
};

function sendMessage<T>(message: Record<string, unknown>): Promise<T> {
  return chrome.runtime.sendMessage(message) as Promise<T>;
}

function normalizeUrl(): string {
  const url = urlInput.value.trim() || DEFAULT_WS_URL;
  if (!/^wss?:\/\//.test(url)) {
    throw new Error('地址必须以 ws:// 或 wss:// 开头');
  }
  return url;
}

function renderDetail(value: unknown): void {
  detailEl.textContent = JSON.stringify(value, null, 2);
}

async function refreshStatus(): Promise<void> {
  const status = await sendMessage<StatusResponse>({ type: 'GET_STATUS' });
  if (status.error) {
    statusEl.textContent = `状态异常：${status.error}`;
    statusEl.dataset.state = 'error';
    renderDetail(status);
    return;
  }

  const connected = status.connected === true;
  statusEl.textContent = connected ? '已连接' : '未连接';
  statusEl.dataset.state = connected ? 'connected' : 'disconnected';
  if (status.serverUrl) {
    urlInput.value = status.serverUrl;
  } else if (!urlInput.value) {
    urlInput.value = DEFAULT_WS_URL;
  }
  renderDetail(status);
}

testButton.addEventListener('click', async () => {
  try {
    const url = normalizeUrl();
    testButton.disabled = true;
    testButton.textContent = '测试中...';
    const result = await sendMessage<TestResponse>({ type: 'TEST_CONNECTION', url });
    renderDetail(result);
    statusEl.textContent = result.ok ? '连接测试成功' : `连接测试失败：${result.reason || result.error}`;
    statusEl.dataset.state = result.ok ? 'connected' : 'error';
  } catch (error) {
    statusEl.textContent = error instanceof Error ? error.message : String(error);
    statusEl.dataset.state = 'error';
  } finally {
    testButton.disabled = false;
    testButton.textContent = '测试';
  }
});

connectButton.addEventListener('click', async () => {
  try {
    const url = normalizeUrl();
    connectButton.disabled = true;
    await sendMessage({ type: 'CONNECT', url });
    await refreshStatus();
  } catch (error) {
    statusEl.textContent = error instanceof Error ? error.message : String(error);
    statusEl.dataset.state = 'error';
  } finally {
    connectButton.disabled = false;
  }
});

disconnectButton.addEventListener('click', async () => {
  disconnectButton.disabled = true;
  await sendMessage({ type: 'DISCONNECT' });
  await refreshStatus();
  disconnectButton.disabled = false;
});

void refreshStatus();
globalThis.setInterval(() => {
  void refreshStatus();
}, 2_000);
