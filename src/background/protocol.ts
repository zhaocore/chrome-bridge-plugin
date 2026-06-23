const DEFAULT_WS_PORT_RANGE = { start: 10089, end: 10089 } as const;
const DEFAULT_WS_HOST = '127.0.0.1';
const DEFAULT_WS_PATH = '/ws';

function createPortRange(start: number, end: number): number[] {
  return Array.from({ length: end - start + 1 }, (_, index) => start + index);
}

function parsePortList(value: unknown): number[] {
  if (typeof value !== 'string' || !value.trim()) {
    return [];
  }

  const rawPorts = value.trim().replace(/^\[/, '').replace(/\]$/, '').split(',');
  const ports = rawPorts
    .map((port) => Number(port.trim()))
    .filter((port) => Number.isInteger(port) && port > 0 && port <= 65_535);

  return [...new Set(ports)];
}

export const DEFAULT_WS_PORTS = createPortRange(
  DEFAULT_WS_PORT_RANGE.start,
  DEFAULT_WS_PORT_RANGE.end
);
export const WS_PORTS = parsePortList(import.meta.env.VITE_WS_PORTS);
export const ACTIVE_WS_PORTS = WS_PORTS.length > 0 ? WS_PORTS : DEFAULT_WS_PORTS;
export const DEFAULT_WS_URLS = ACTIVE_WS_PORTS.map(
  (port) => `ws://${DEFAULT_WS_HOST}:${port}${DEFAULT_WS_PATH}`
);
export const DEFAULT_WS_URL = DEFAULT_WS_URLS[0];
export const PORT_SCAN_TIMEOUT_MS = 1_000;
export const RECONNECT_ALARM = 'chrome-bridge-lite-reconnect';
export const HEALTHCHECK_ALARM = 'chrome-bridge-lite-healthcheck';
export const RECONNECT_DELAY_MS = 5_000;
export const HEALTHCHECK_INTERVAL_MINUTES = 0.5;

export const STORAGE_KEYS = {
  shouldReconnect: 'chrome_bridge_lite_should_reconnect',
  wsUrl: 'chrome_bridge_lite_ws_url',
  autoPortDiscovery: 'chrome_bridge_lite_auto_port_discovery',
  localUrl: 'chrome_bridge_lite_local_url'
} as const;

export type JsonValue =
  | string
  | number
  | boolean
  | null
  | JsonValue[]
  | { [key: string]: JsonValue };

export type ToolArgs = Record<string, unknown> & {
  _tabId?: number;
  _tabIds?: number[];
  _session?: string;
  group_title?: string;
};

export type ToolResult = Record<string, unknown> | unknown[] | string | number | boolean | null;

export type ToolCallPayload = {
  name?: string;
  args?: ToolArgs;
};

export type BridgeMessage =
  | { type: 'ping'; requestId?: string }
  | { type: 'hello_ack'; requestId?: string }
  | { type: 'tool_call'; requestId?: string; payload?: ToolCallPayload }
  | { type: string; requestId?: string; payload?: unknown };

export type Tool = {
  name: string;
  execute(args: ToolArgs): Promise<ToolResult>;
};

export function requireString(args: ToolArgs, key: string, toolName: string): string {
  const value = args[key];
  if (typeof value !== 'string' || !value) {
    throw new Error(`${toolName}: ${key} is required`);
  }
  return value;
}

export function optionalString(args: ToolArgs, key: string): string | undefined {
  const value = args[key];
  return typeof value === 'string' ? value : undefined;
}

export function optionalBoolean(args: ToolArgs, key: string): boolean | undefined {
  const value = args[key];
  return typeof value === 'boolean' ? value : undefined;
}

export function optionalNumber(args: ToolArgs, key: string): number | undefined {
  const value = args[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}
