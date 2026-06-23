import {
  BridgeMessage,
  DEFAULT_WS_URL,
  DEFAULT_WS_URLS,
  HEALTHCHECK_ALARM,
  HEALTHCHECK_INTERVAL_MINUTES,
  PORT_SCAN_TIMEOUT_MS,
  RECONNECT_ALARM,
  RECONNECT_DELAY_MS,
  STORAGE_KEYS,
  ToolArgs,
  ToolResult
} from './protocol';

export type ToolExecutor = (name: string, args: ToolArgs) => Promise<ToolResult>;

export class BridgeSocket {
  private socket: WebSocket | null = null;
  private state: 'connected' | 'connecting' | 'disconnected' = 'disconnected';
  private currentUrl = '';
  private shouldReconnect = false;
  private reconnectTimer: ReturnType<typeof globalThis.setTimeout> | null = null;
  private isDisconnecting = false;
  private autoPortDiscovery = true;

  constructor(private readonly executeTool: ToolExecutor) {}

  private async updateActionIcon(connected: boolean): Promise<void> {
    const prefix = connected ? 'connected' : 'disconnected';
    await chrome.action.setIcon({
      path: {
        16: `icons/${prefix}-16.png`,
        32: `icons/${prefix}-32.png`,
        48: `icons/${prefix}-48.png`,
        128: `icons/${prefix}-128.png`
      }
    });
  }

  isConnected(): boolean {
    return this.state === 'connected';
  }

  getServerUrl(): string {
    return this.currentUrl;
  }

  async startHealthcheck(): Promise<void> {
    await chrome.alarms.create(HEALTHCHECK_ALARM, {
      periodInMinutes: HEALTHCHECK_INTERVAL_MINUTES
    });
  }

  async handleHealthcheckAlarm(): Promise<void> {
    if (this.state === 'connected' || this.state === 'connecting') {
      return;
    }

    const target = await this.resolveReconnectTarget();
    if (!target) {
      return;
    }

    const probeUrl = target.autoPortDiscovery
      ? ((await this.findConnectableUrl()) ?? DEFAULT_WS_URL)
      : target.url;

    if (!probeUrl) {
      return;
    }

    const result = await this.testConnection(probeUrl, PORT_SCAN_TIMEOUT_MS);

    if (result.ok) {
      await this.connect(target.autoPortDiscovery ? undefined : target.url);
    }
  }

  async connect(url?: string): Promise<void> {
    const autoPortDiscovery = !url;
    if (!autoPortDiscovery && url !== this.currentUrl && this.state !== 'disconnected') {
      await this.disconnect();
    }

    if (this.state === 'connecting' || this.state === 'connected') {
      return;
    }

    const targetUrl = autoPortDiscovery ? await this.findAvailableDefaultUrl() : url;
    await this.openSocket(targetUrl, autoPortDiscovery);
  }

  private async openSocket(targetUrl: string, autoPortDiscovery: boolean): Promise<void> {
    this.currentUrl = targetUrl;
    this.shouldReconnect = true;
    this.isDisconnecting = false;
    this.autoPortDiscovery = autoPortDiscovery;
    this.state = 'connecting';

    await chrome.storage.session.set({
      [STORAGE_KEYS.shouldReconnect]: true,
      [STORAGE_KEYS.wsUrl]: targetUrl,
      [STORAGE_KEYS.autoPortDiscovery]: autoPortDiscovery
    });
    await chrome.storage.local.set({
      [STORAGE_KEYS.localUrl]: targetUrl,
      [STORAGE_KEYS.autoPortDiscovery]: autoPortDiscovery
    });

    try {
      const socket = new WebSocket(targetUrl);
      this.socket = socket;

      socket.addEventListener('open', () => {
        if (this.isDisconnecting) {
          socket.close();
          return;
        }

        this.state = 'connected';
        this.clearReconnectTimer();
        void this.updateActionIcon(true);
        this.send({
          type: 'hello',
          payload: {
            extensionName: 'chrome-bridge-lite',
            extensionVersion: chrome.runtime.getManifest().version
          }
        });
      });

      socket.addEventListener('message', (event) => {
        try {
          this.handleMessage(JSON.parse(String(event.data)) as BridgeMessage);
        } catch (error) {
          console.error('[chrome-bridge-lite] invalid ws message', error);
        }
      });

      socket.addEventListener('close', () => {
        if (this.socket !== socket) return;
        this.socket = null;
        this.state = 'disconnected';
        void this.updateActionIcon(false);

        if (!this.isDisconnecting && this.shouldReconnect) {
          this.scheduleReconnect();
        }
      });

      socket.addEventListener('error', (error) => {
        console.error('[chrome-bridge-lite] websocket error', error);
      });
    } catch (error) {
      this.state = 'disconnected';
      void this.updateActionIcon(false);
      console.error('[chrome-bridge-lite] websocket connect failed', error);
      if (this.shouldReconnect) {
        this.scheduleReconnect();
      }
    }
  }

  async disconnect(): Promise<void> {
    this.isDisconnecting = true;
    this.shouldReconnect = false;
    this.clearReconnectTimer();
    await chrome.storage.session.set({ [STORAGE_KEYS.shouldReconnect]: false });
    await chrome.alarms.clear(RECONNECT_ALARM);

    if (this.socket) {
      this.socket.close();
      this.socket = null;
    }

    this.state = 'disconnected';
    await this.updateActionIcon(false);
  }

  async reconnectIfNeeded(): Promise<void> {
    if (this.state === 'connected' || this.state === 'connecting') {
      return;
    }

    const target = await this.resolveReconnectTarget();
    if (!target) {
      return;
    }

    if (!target.autoPortDiscovery && !target.url) {
      return;
    }

    await this.connect(target.autoPortDiscovery ? undefined : target.url);
  }

  private async resolveReconnectTarget(): Promise<
    | { url?: string; autoPortDiscovery: boolean }
    | null
  > {

    const session = await chrome.storage.session.get([
      STORAGE_KEYS.shouldReconnect,
      STORAGE_KEYS.wsUrl,
      STORAGE_KEYS.autoPortDiscovery
    ]);
    const shouldReconnect = session[STORAGE_KEYS.shouldReconnect] === true;
    const sessionUrl = session[STORAGE_KEYS.wsUrl];
    const sessionAutoPortDiscovery =
      session[STORAGE_KEYS.autoPortDiscovery] === true ||
      (session[STORAGE_KEYS.autoPortDiscovery] !== false &&
        typeof sessionUrl === 'string' &&
        DEFAULT_WS_URLS.includes(sessionUrl));

    if (shouldReconnect && sessionAutoPortDiscovery) {
      return { autoPortDiscovery: true };
    }

    if (shouldReconnect && typeof sessionUrl === 'string') {
      return { url: sessionUrl, autoPortDiscovery: false };
    }

    const local = await chrome.storage.local.get([
      STORAGE_KEYS.localUrl,
      STORAGE_KEYS.autoPortDiscovery
    ]);
    const localUrl = local[STORAGE_KEYS.localUrl];
    const localAutoPortDiscovery =
      local[STORAGE_KEYS.autoPortDiscovery] === true ||
      (local[STORAGE_KEYS.autoPortDiscovery] !== false &&
        (typeof localUrl !== 'string' || DEFAULT_WS_URLS.includes(localUrl)));

    if (localAutoPortDiscovery) {
      return { autoPortDiscovery: true };
    }

    if (typeof localUrl === 'string') {
      return { url: localUrl, autoPortDiscovery: false };
    }

    return { autoPortDiscovery: true };
  }

  async testConnection(
    url: string,
    timeoutMs = 5_000
  ): Promise<{ ok: true } | { ok: false; reason: string }> {
    return new Promise((resolve) => {
      let socket: WebSocket;

      try {
        socket = new WebSocket(url);
      } catch (error) {
        resolve({ ok: false, reason: error instanceof Error ? error.message : 'invalid url' });
        return;
      }

      let resolved = false;
      const timer = globalThis.setTimeout(() => {
        if (resolved) return;
        resolved = true;
        socket.close();
        resolve({ ok: false, reason: 'timeout' });
      }, timeoutMs);

      socket.addEventListener('open', () => {
        if (resolved) return;
        resolved = true;
        globalThis.clearTimeout(timer);
        socket.close();
        resolve({ ok: true });
      });

      socket.addEventListener('error', () => {
        if (resolved) return;
        resolved = true;
        globalThis.clearTimeout(timer);
        socket.close();
        resolve({ ok: false, reason: 'connect failed' });
      });
    });
  }

  private scheduleReconnect(): void {
    this.clearReconnectTimer();
    this.reconnectTimer = globalThis.setTimeout(() => {
      void this.connect(this.autoPortDiscovery ? undefined : this.currentUrl);
    }, RECONNECT_DELAY_MS);
    void chrome.alarms.create(RECONNECT_ALARM, { delayInMinutes: 1 });
  }

  private async findAvailableDefaultUrl(): Promise<string> {
    const connectableUrl = await this.findConnectableUrl();
    if (connectableUrl) {
      return connectableUrl;
    }

    return DEFAULT_WS_URL;
  }

  async findConnectableUrl(): Promise<string | null> {
    for (const candidateUrl of DEFAULT_WS_URLS) {
      const result = await this.testConnection(candidateUrl, PORT_SCAN_TIMEOUT_MS);
      if (result.ok) {
        return candidateUrl;
      }
    }

    return null;
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer !== null) {
      globalThis.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    void chrome.alarms.clear(RECONNECT_ALARM);
  }

  private handleMessage(message: BridgeMessage): void {
    switch (message.type) {
      case 'ping':
        this.send({ type: 'pong', responseToRequestId: message.requestId });
        return;
      case 'hello_ack':
        return;
      case 'tool_call':
        void this.handleToolCall(message);
        return;
      default:
        console.log('[chrome-bridge-lite] unhandled ws message', message.type);
    }
  }

  private async handleToolCall(message: BridgeMessage): Promise<void> {
    const payload = 'payload' in message ? message.payload : undefined;

    if (!payload || typeof payload !== 'object' || !('name' in payload)) {
      this.send({
        type: 'tool_result',
        responseToRequestId: message.requestId,
        payload: { error: 'missing tool name' }
      });
      return;
    }

    const toolPayload = payload as { name?: unknown; args?: unknown };
    const name = typeof toolPayload.name === 'string' ? toolPayload.name : '';
    const args =
      toolPayload.args && typeof toolPayload.args === 'object'
        ? (toolPayload.args as ToolArgs)
        : {};

    try {
      const data = await this.executeTool(name, args);
      this.send({
        type: 'tool_result',
        responseToRequestId: message.requestId,
        payload: { data }
      });
    } catch (error) {
      this.send({
        type: 'tool_result',
        responseToRequestId: message.requestId,
        payload: { error: error instanceof Error ? error.message : String(error) }
      });
    }
  }

  private send(message: Record<string, unknown>): void {
    if (this.socket?.readyState === WebSocket.OPEN) {
      this.socket.send(JSON.stringify(message));
    }
  }
}
