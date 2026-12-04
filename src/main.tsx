import './shared/base.css';
import './shared/common.css';
import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { invoke, isTauri } from '@tauri-apps/api/core';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { WorkbenchTheme } from './theme/WorkbenchTheme';
import { AgentDetection, AgentInventory, type InstalledAgent } from './features/agent/AgentPicker';
import { SettingsContext, useWorkbenchSettings } from './features/settings/useWorkbenchSettings';
import { Workspaces } from './features/workspace/Workspaces';

// Data comes from local Tauri commands: window focus and network state say nothing about freshness,
// and errors such as a missing migration should surface at once rather than after retries.
const queryClient = new QueryClient({
  defaultOptions: { queries: { refetchOnWindowFocus: false, refetchOnReconnect: false, retry: false } },
});

function Desktop() {
  const settings = useWorkbenchSettings();
  const [agents, setAgents] = useState<InstalledAgent[]>([]);
  const [loading, setLoading] = useState(isTauri);
  const [error, setError] = useState(false);
  const [revision, refresh] = useState(0);
  useEffect(() => {
    if (!isTauri()) return;
    let active = true;
    setLoading(true);
    setError(false);
    invoke<InstalledAgent[]>('detect_agents')
      .then(result => { if (active) setAgents(result); })
      .catch(() => { if (active) setError(true); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [revision]);

  const detection = { loading, error, refresh: () => refresh(n => n + 1) };
  return <SettingsContext.Provider value={settings}><AgentInventory.Provider value={agents}>
    <AgentDetection.Provider value={detection}><Workspaces/></AgentDetection.Provider>
  </AgentInventory.Provider></SettingsContext.Provider>;
}

createRoot(document.getElementById('root')!).render(
  <QueryClientProvider client={queryClient}><WorkbenchTheme><Desktop /></WorkbenchTheme></QueryClientProvider>,
);
