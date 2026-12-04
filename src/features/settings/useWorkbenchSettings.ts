import { createContext, useCallback, useEffect, useRef, useState } from 'react';
import { invoke, isTauri } from '@tauri-apps/api/core';

export interface Settings { revision: number; defaultWorker: string; parallelWorkers: number; stepTimeoutMinutes: number }

export function useWorkbenchSettings() {
  const [value, setValue] = useState<Settings>();
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(isTauri);
  const latest = useRef(0);

  const reload = useCallback(async () => {
    const request = ++latest.current;
    setLoading(true);
    setError('');
    try {
      const result = await invoke<Settings>('get_workbench_settings');
      if (request !== latest.current) return false;
      setValue(result);
      return true;
    } catch (e) {
      if (request === latest.current) setError(typeof e === 'string' ? e : '无法读取本机设置');
      return false;
    } finally {
      if (request === latest.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!isTauri()) return;
    void reload();
    return () => { latest.current++; };
  }, [reload]);
  function acceptSaved(result: Settings) {
    setValue(result);
    setError('');
  }
  return { value, error, loading, reload, acceptSaved };
}

export const SettingsContext = createContext<ReturnType<typeof useWorkbenchSettings> | null>(null);
