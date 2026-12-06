import { isTauri } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';

export interface RunsChangedPayload {
  runId?: string | null;
}

export interface SessionChangedPayload {
  workspace: string;
  running: boolean;
}

function subscribe<T>(event: string, handler: (payload: T) => void): () => void {
  if (!isTauri()) return () => {};
  let disposed = false;
  let unlisten: (() => void) | undefined;
  void listen<T>(event, ({ payload }) => {
    if (!disposed) handler(payload);
  }).then(fn => {
    if (disposed) fn();
    else unlisten = fn;
  });
  return () => {
    disposed = true;
    unlisten?.();
  };
}

export function onRunsChanged(handler: (payload: RunsChangedPayload) => void) {
  return subscribe<RunsChangedPayload>('loom://runs-changed', handler);
}

export function onSessionChanged(handler: (payload: SessionChangedPayload) => void) {
  return subscribe<SessionChangedPayload>('loom://session-changed', handler);
}

export function onWorkspacesChanged(handler: () => void) {
  return subscribe<unknown>('loom://workspaces-changed', () => handler());
}
