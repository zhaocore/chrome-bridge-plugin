/// <reference types="chrome" />

const attachedTabIds = new Set<number>();

let activeAttachedTabId: number | null = null;
let lastTargetTabId: number | null = null;

chrome.tabs.onRemoved.addListener((tabId) => {
  attachedTabIds.delete(tabId);
  if (activeAttachedTabId === tabId) activeAttachedTabId = null;
  if (lastTargetTabId === tabId) lastTargetTabId = null;
});

chrome.debugger.onDetach.addListener((source) => {
  if (!source.tabId) return;
  attachedTabIds.delete(source.tabId);
  if (activeAttachedTabId === source.tabId) activeAttachedTabId = null;
});

export async function attachToTab(tabId: number): Promise<void> {
  if (attachedTabIds.has(tabId)) {
    activeAttachedTabId = tabId;
    return;
  }

  // Chrome allows only one debugger attachment per tab. Detaching first makes
  // reconnects deterministic when the worker was restarted or a previous tool failed.
  try {
    await chrome.debugger.detach({ tabId });
  } catch {
    // The tab may not have been attached. That is fine.
  }

  await chrome.debugger.attach({ tabId }, '1.3');
  attachedTabIds.add(tabId);
  activeAttachedTabId = tabId;
}

export async function sendCdp<T = Record<string, unknown>>(
  method: string,
  params: Record<string, unknown> = {}
): Promise<T> {
  if (activeAttachedTabId === null) {
    throw new Error('No tab attached. Attach a tab before sending CDP commands.');
  }
  const result = await chrome.debugger.sendCommand({ tabId: activeAttachedTabId }, method, params);
  return result as T;
}

export async function getTargetTab(): Promise<chrome.tabs.Tab> {
  if (activeAttachedTabId !== null) {
    try {
      return await chrome.tabs.get(activeAttachedTabId);
    } catch {
      attachedTabIds.delete(activeAttachedTabId);
      activeAttachedTabId = null;
    }
  }

  if (lastTargetTabId !== null) {
    try {
      return await chrome.tabs.get(lastTargetTabId);
    } catch {
      lastTargetTabId = null;
    }
  }

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id) {
    throw new Error('No active tab found.');
  }

  lastTargetTabId = tab.id;
  return tab;
}

export function rememberTargetTab(tabId: number): void {
  lastTargetTabId = tabId;
}

export function markActiveAttached(tabId: number): void {
  activeAttachedTabId = tabId;
}

export function getActiveAttachedTabId(): number | null {
  return activeAttachedTabId;
}
