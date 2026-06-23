import { HEALTHCHECK_ALARM, RECONNECT_ALARM } from './protocol';
import { executeTool, registerTools } from './tools';
import { BridgeSocket } from './wsClient';

registerTools();

const bridge = new BridgeSocket(executeTool);

void chrome.action.setIcon({
  path: {
    16: 'icons/disconnected-16.png',
    32: 'icons/disconnected-32.png',
    48: 'icons/disconnected-48.png',
    128: 'icons/disconnected-128.png'
  }
});

void bridge.reconnectIfNeeded();
void bridge.startHealthcheck();

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === RECONNECT_ALARM) {
    void bridge.reconnectIfNeeded();
    return;
  }

  if (alarm.name === HEALTHCHECK_ALARM) {
    void bridge.handleHealthcheckAlarm();
  }
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  void (async () => {
    try {
      switch (message.type) {
        case 'GET_STATUS':
          sendResponse({
            connected: bridge.isConnected(),
            serverUrl: bridge.getServerUrl()
          });
          return;
        case 'CONNECT':
          if (typeof message.url !== 'string') {
            throw new Error('CONNECT requires url');
          }
          await bridge.connect(message.url);
          sendResponse({ success: true });
          return;
        case 'DISCONNECT':
          await bridge.disconnect();
          sendResponse({ success: true });
          return;
        case 'TEST_CONNECTION':
          if (typeof message.url !== 'string') {
            throw new Error('TEST_CONNECTION requires url');
          }
          sendResponse(await bridge.testConnection(message.url));
          return;
        case 'GENERATE_CONNECTION': {
          if (typeof message.serverBase !== 'string') {
            throw new Error('GENERATE_CONNECTION requires serverBase');
          }
          const response = await fetch(`${message.serverBase}/api/connections`, {
            method: 'POST'
          });
          if (!response.ok) {
            throw new Error(`Server error: ${response.status}`);
          }
          sendResponse(await response.json());
          return;
        }
        default:
          sendResponse({ error: `unknown type: ${String(message.type)}` });
      }
    } catch (error) {
      sendResponse({ error: error instanceof Error ? error.message : String(error) });
    }
  })();

  // The response is sent asynchronously from the promise above.
  return true;
});
