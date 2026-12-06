import './shared/base.css';
import './shared/common.css';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { agentApi, isTauri } from './api';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { WorkbenchTheme } from './theme/WorkbenchTheme';
import { AgentDetection, AgentInventory, type InstalledAgent } from './features/agent/AgentPicker';
import { clearModelsCache } from './features/agent/TuningPicker';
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
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    if (!isTauri()) return;
    let active = true;
    setLoading(true);
    setError(false);
    agentApi.detect<InstalledAgent[]>(revision > 0)
      .then(result => { if (active) setAgents(result); })
      .catch(() => { if (active) setError(true); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [revision]);

  const refresh = useCallback(() => {
    clearModelsCache();
    void queryClient.invalidateQueries({ queryKey: ['agent-models'] });
    setRevision(n => n + 1);
  }, []);
  const detection = useMemo(() => ({ loading, error, refresh }), [loading, error, refresh]);
  return <SettingsContext.Provider value={settings}><AgentInventory.Provider value={agents}>
    <AgentDetection.Provider value={detection}><Workspaces/></AgentDetection.Provider>
  </AgentInventory.Provider></SettingsContext.Provider>;
}

createRoot(document.getElementById('root')!).render(
  <QueryClientProvider client={queryClient}><WorkbenchTheme><Desktop /></WorkbenchTheme></QueryClientProvider>,
);
