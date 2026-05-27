export const DEFAULT_WS_URL = 'ws://127.0.0.1:10086/ws';
export const RECONNECT_ALARM = 'webbridge-lite-reconnect';
export const RECONNECT_DELAY_MS = 5_000;

export const STORAGE_KEYS = {
  shouldReconnect: 'webbridge_lite_should_reconnect',
  wsUrl: 'webbridge_lite_ws_url',
  localUrl: 'webbridge_lite_local_url'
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
