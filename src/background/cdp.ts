/**
 * Chrome DevTools Protocol (CDP) 封装模块
 *
 * 管理浏览器标签页的 debugger 附加/分离，
 * 并提供向当前活动标签页发送 CDP 命令的统一接口。
 */

/// <reference types="chrome" />

import { STORAGE_KEYS } from './protocol';

/** 已附加 debugger 的标签页 ID 集合 */
const attachedTabIds = new Set<number>();

const CDP_EXTENSION_ACCESS_DENIED =
  'Cannot access a chrome-extension:// URL of different extension';

/** 其他扩展 frame 阻止 CDP 时展示给用户的提示。 */
export const EXTENSION_CONFLICT_MESSAGE = '与其他插件冲突，请关闭其他插件后重试';

/** 当前活动附加的标签页 ID */
let activeAttachedTabId: number | null = null;
/** 上一次操作的目标标签页 ID（用于快速复用） */
let lastTargetTabId: number | null = null;

/** 验证标签页是可由 CDP 操作的普通网页。 */
function assertDebuggableTab(tab: chrome.tabs.Tab, operation: string): void {
  if (!tab.id) {
    throw new Error(`${operation}: target tab has no id.`);
  }

  const url = tab.url;
  if (!url) {
    throw new Error(`${operation}: target tab ${tab.id} has no URL.`);
  }

  let protocol: string;
  try {
    protocol = new URL(url).protocol;
  } catch {
    throw new Error(`${operation}: target tab ${tab.id} has an invalid URL: ${url}`);
  }

  if (protocol !== 'http:' && protocol !== 'https:') {
    throw new Error(
      `${operation}: target tab ${tab.id} is not a web page: ${url}. ` +
        'Open or select an http(s) page before running DOM or CDP tools.'
    );
  }
}

/** 从会话存储恢复后台目标标签页 ID。 */
async function restoreTargetTabId(): Promise<number | null> {
  if (lastTargetTabId !== null) {
    return lastTargetTabId;
  }

  const stored = await chrome.storage.session.get(STORAGE_KEYS.targetTabId);
  const tabId = stored[STORAGE_KEYS.targetTabId];
  if (typeof tabId !== 'number' || !Number.isInteger(tabId) || tabId <= 0) {
    return null;
  }

  lastTargetTabId = tabId;
  return tabId;
}

/** 清除已关闭或不可访问标签页的持久化目标。 */
async function clearRememberedTarget(tabId: number): Promise<void> {
  const stored = await chrome.storage.session.get(STORAGE_KEYS.targetTabId);
  const storedTabId = stored[STORAGE_KEYS.targetTabId];
  if (lastTargetTabId === tabId) {
    lastTargetTabId = null;
  }
  if (storedTabId === tabId) {
    await chrome.storage.session.remove(STORAGE_KEYS.targetTabId);
  }
}

/** 标签页关闭时清理对应的附加状态 */
chrome.tabs.onRemoved.addListener((tabId) => {
  attachedTabIds.delete(tabId);
  if (activeAttachedTabId === tabId) activeAttachedTabId = null;
  void clearRememberedTarget(tabId).catch((error: unknown) => {
    console.error('[chrome-bridge] failed to clear removed target tab', { error, tabId });
  });
});

/** debugger 分离时清理对应的附加状态 */
chrome.debugger.onDetach.addListener((source, reason) => {
  if (!source.tabId) return;
  attachedTabIds.delete(source.tabId);
  if (activeAttachedTabId === source.tabId) activeAttachedTabId = null;
  console.warn('[chrome-bridge] cdp detached', { tabId: source.tabId, reason });
});

/**
 * 附加 debugger 到指定标签页。
 * 如果已附加则直接设为活动标签页，否则建立新连接。
 * @param tabId 目标标签页 ID
 */
export async function attachToTab(tabId: number): Promise<void> {
  let tab: chrome.tabs.Tab;
  try {
    tab = await chrome.tabs.get(tabId);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`attach: failed to read target tab ${tabId}: ${message}`, { cause: error });
  }
  assertDebuggableTab(tab, 'attach');
  await rememberTargetTab(tabId);

  if (attachedTabIds.has(tabId)) {
    activeAttachedTabId = tabId;
    return;
  }

  try {
    await chrome.debugger.attach({ tabId }, '1.3');
  } catch (error) {
    const latestTab = await chrome.tabs.get(tabId).catch(() => tab);
    const message = error instanceof Error ? error.message : String(error);
    const diagnostic = message.includes(CDP_EXTENSION_ACCESS_DENIED)
      ? `${message}；${EXTENSION_CONFLICT_MESSAGE}`
      : message;
    if (diagnostic !== message) {
      try {
        await chrome.storage.session.set({ [STORAGE_KEYS.lastDiagnostic]: EXTENSION_CONFLICT_MESSAGE });
      } catch (storageError) {
        console.error('[chrome-bridge] failed to save extension conflict diagnostic', { storageError, tabId });
      }
    }
    throw new Error(
      `attach: debugger attach failed for tab ${tabId} ` +
        `(url=${latestTab.url ?? ''}, pendingUrl=${latestTab.pendingUrl ?? ''}): ${diagnostic}`,
      { cause: error }
    );
  }
  attachedTabIds.add(tabId);
  activeAttachedTabId = tabId;
  try {
    await chrome.storage.session.remove(STORAGE_KEYS.lastDiagnostic);
  } catch (storageError) {
    console.error('[chrome-bridge] failed to clear extension conflict diagnostic', { storageError, tabId });
  }
  console.debug('[chrome-bridge] cdp attached', { tabId, url: tab.url });
}

/** 判断 Chrome 是否因其他扩展 frame 而拒绝 CDP 访问。 */
export function isCdpExtensionAccessDenied(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return message.includes(CDP_EXTENSION_ACCESS_DENIED);
}

/**
 * 向当前活动附加的标签页发送 CDP 命令。
 * @param method CDP 方法名（如 'Page.navigate'）
 * @param params 方法参数
 * @returns CDP 响应结果
 */
export async function sendCdp<T = Record<string, unknown>>(
  method: string,
  params: Record<string, unknown> = {}
): Promise<T> {
  if (activeAttachedTabId === null) {
    throw new Error('No tab attached. Attach a tab before sending CDP commands.');
  }
  const tab = await chrome.tabs.get(activeAttachedTabId);
  assertDebuggableTab(tab, method);
  console.debug('[chrome-bridge] cdp command', { method, tabId: activeAttachedTabId, url: tab.url });
  const result = await chrome.debugger.sendCommand({ tabId: activeAttachedTabId }, method, params);
  return result as T;
}

/**
 * 获取目标标签页：优先使用当前活动附加的标签页，
 * 其次尝试上一次操作的标签页，最后回退到当前窗口的活动标签页。
 * 此处只做目标选择，不校验 URL 可调试性：允许 navigate 工具取得
 * 特殊页面（chrome:// 等）标签后执行替换逻辑；校验由真正执行
 * DOM/CDP 操作的 attachToTab/sendCdp 负责。
 * @returns 目标标签页对象
 */
export async function getTargetTab(): Promise<chrome.tabs.Tab> {
  if (activeAttachedTabId !== null) {
    let tab: chrome.tabs.Tab;
    try {
      tab = await chrome.tabs.get(activeAttachedTabId);
    } catch {
      attachedTabIds.delete(activeAttachedTabId);
      activeAttachedTabId = null;
      return getTargetTab();
    }
    return tab;
  }

  const rememberedTabId = await restoreTargetTabId();
  if (rememberedTabId !== null) {
    let tab: chrome.tabs.Tab;
    try {
      tab = await chrome.tabs.get(rememberedTabId);
    } catch {
      await clearRememberedTarget(rememberedTabId);
      return getTargetTab();
    }
    return tab;
  }

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab) {
    throw new Error('No active tab found.');
  }
  await rememberTargetTab(tab.id!);
  return tab;
}

/** 记住上一次操作的目标标签页 ID，便于后续快速复用 */
export async function rememberTargetTab(tabId: number): Promise<void> {
  lastTargetTabId = tabId;
  await chrome.storage.session.set({ [STORAGE_KEYS.targetTabId]: tabId });
}

/** 标记指定标签页为当前活动附加的标签页 */
export function markActiveAttached(tabId: number): void {
  activeAttachedTabId = tabId;
}

/** 获取当前活动附加的标签页 ID */
export function getActiveAttachedTabId(): number | null {
  return activeAttachedTabId;
}
