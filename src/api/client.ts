import { invoke, isTauri, type InvokeArgs } from '@tauri-apps/api/core';

export { isTauri };

export function invokeCommand<T>(command: string, args?: InvokeArgs): Promise<T> {
  return invoke<T>(command, args);
}

/** Tauri commands in Loom reject with a localized plain string rather than an Error object. */
export function ipcErrorMessage(reason: unknown, fallback: string): string {
  if (typeof reason === 'string' && reason.trim()) return reason;
  if (reason instanceof Error && reason.message.trim()) return reason.message;
  return fallback;
}
