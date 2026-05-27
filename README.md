# WebBridge Lite

这是一个用 TypeScript + Vite 写的 Chrome MV3 插件示例，用来复刻前面分析到的 Kimi WebBridge 核心链路：

```text
local daemon
  <-> ws://127.0.0.1:10086/ws
Chrome extension background service worker
  <-> chrome.debugger / Chrome DevTools Protocol
active Chrome tab
```

它没有复制原插件的压缩代码，而是用清晰的源码重新实现同类结构，便于阅读和二次开发。

## 功能

- popup 连接管理：`GET_STATUS`、`CONNECT`、`DISCONNECT`、`TEST_CONNECTION`
- WebSocket 协议：`hello`、`ping/pong`、`tool_call`、`tool_result`
- Chrome DevTools Protocol 桥接：通过 `chrome.debugger.attach` 和 `chrome.debugger.sendCommand`
- 工具注册表：
  - `navigate`
  - `find_tab`
  - `evaluate`
  - `network`
  - `snapshot`
  - `click`
  - `fill`
  - `mouse_click`
  - `cdp`
  - `key_type`
  - `send_keys`
  - `screenshot`
  - `save_as_pdf`
  - `upload`
  - `close_tab`
  - `list_tabs`
  - `close_session`

## 开发

```bash
cd extensions/kimi-webbridge-lite
npm install
npm run typecheck
npm run build
```

构建产物在 `dist/`。在 Chrome 里打开 `chrome://extensions`，开启开发者模式，然后选择 `dist/` 作为“加载已解压的扩展程序”。

## tool_call 格式

daemon 侧向插件发送：

```json
{
  "type": "tool_call",
  "requestId": "req-1",
  "payload": {
    "name": "navigate",
    "args": {
      "url": "https://example.com",
      "newTab": true
    }
  }
}
```

插件返回：

```json
{
  "type": "tool_result",
  "responseToRequestId": "req-1",
  "payload": {
    "data": {
      "success": true,
      "url": "https://example.com",
      "tabId": 123
    }
  }
}
```

## 安全边界

这个插件声明了 `debugger`、`tabs`、`activeTab`、`storage`、`alarms`、`tabGroups`、`windows` 和 `<all_urls>` 权限。连接的 daemon 可以读取页面、点击、输入、截图、保存 PDF、上传文件和关闭标签页。只连接可信的本地服务。
