import { useCallback, useEffect } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ipcErrorMessage, runApi, type Run, type Task } from '../../api';
import { onRunsChanged } from '../../shared/events';
import { proposalOpen } from './ProposalPanel';

export type { Run, RunControl, Task } from '../../api';
export const inQueue = (run:Run) => !!run.control && !['cancelled','succeeded','failed'].includes(run.control.phase);
export const isHumanWaiting = (task: Task) =>
  task.step_kind === 'human' && (task.state === 'ready' || task.state === 'awaiting_approval');
export const states: Record<string, string> = {
  returned:'已打回',superseded:'历史轮次',
  queued:'排队中',planning:'规划中',question:'等待答复',paused:'已暂停',cancelling:'正在取消',
  awaiting_approval:'待人工放行', ready: '就绪', waiting: '等待前置步骤', running: '执行中', succeeded: '已完成', failed: '失败', cancelled: '已取消', pending: '等待确认',
};
export function runState(run: Run) {
  if (run.control?.paused) return 'paused';
  if (run.control && run.control.phase!=='running') return run.control.phase;
  if (proposalOpen(run.change)) return 'pending';
  if (run.tasks.some(isHumanWaiting)) return 'awaiting_approval';
  for (const state of ['running', 'failed', 'awaiting_approval', 'ready', 'cancelled', 'waiting']) {
    if (run.tasks.some(task => task.state === state)) return state;
  }
  return run.control?.phase ?? 'succeeded';
}

import { agentNames } from '../../shared/agents';
export { agentNames } from '../../shared/agents';
// How a step state reads on antd Steps: done, under way, failed, or not started yet.
export function stepStatus(state: string): 'finish' | 'process' | 'error' | 'wait' {
  if (state === 'succeeded') return 'finish';
  if (state === 'failed') return 'error';
  if (['running', 'ready', 'awaiting_approval', 'pending'].includes(state)) return 'process';
  return 'wait';
}
const firstLine = (text: string) => text.trim().split('\n')[0];

// `action` means the run waits for the user; `error` means it stopped and needs a look.
export type Attention = 'action' | 'error';
export interface RunDigest { state: string; line: string; attention?: Attention }

export function runDigest(run: Run): RunDigest {
  const state = runState(run);
  const tasks = run.tasks.filter(t => t.state !== 'returned' && t.state !== 'superseded');
  const keys = (s: string) => tasks.filter(t => t.state === s).map(t => t.key).join('、');
  const detail = run.control?.detail ? firstLine(run.control.detail) : '';
  const done = tasks.filter(t => t.state === 'succeeded').length;
  switch (state) {
    case 'question': return { state, line: '等你回答' + (detail ? '：' + detail : ''), attention: 'action' };
    case 'pending': return { state, line: '流程变更待确认', attention: 'action' };
    case 'awaiting_approval': {
      const waitingHumans = tasks.filter(isHumanWaiting).map(t => t.key);
      if (waitingHumans.length) return { state, line: '待人工接管：' + waitingHumans.join('、'), attention: 'action' };
      return { state, line: '待放行：' + keys('awaiting_approval'), attention: 'action' };
    }
    case 'paused': return { state, line: '已暂停' };
    case 'failed': return { state, line: '失败：' + (keys('failed') || detail || '流程未完成'), attention: 'error' };
    case 'running': {
      const running = tasks.filter(t => t.state === 'running');
      const agents = [...new Set(running.map(t => agentNames[t.agent] ?? t.agent))].join('、');
      return { state, line: '执行中：' + running.map(t => t.key).join('、') + (agents ? ' · ' + agents : '') };
    }
    case 'succeeded': return { state, line: tasks.length ? `已完成 · ${done} 步` : '已完成' };
    case 'waiting': case 'ready': return { state, line: `进行中 · ${done}/${tasks.length} 步` };
    default: return { state, line: states[state] ?? state };
  }
}

const active = (runs: Run[]) => runs.some(run => inQueue(run) || run.change?.status === 'preparing' || run.tasks.some(task =>
  task.state === 'running' || (task.state === 'ready' && !proposalOpen(run.change))));

const noRuns: Run[] = [];

export function useTaskRuns(directory?: string) {
  const client = useQueryClient();
  const queryKey = ['task-runs', directory];
  // Tauri commands reject with the backend's message string, not an Error.
  const query = useQuery<Run[], unknown>({
    queryKey,
    queryFn: () => runApi.list(directory!),
    enabled: !!directory,
    // Backend events drive live refreshes; keep a coarse 10s fallback while active.
    refetchInterval: ({state}) => state.status !== 'error' && state.data && active(state.data) ? 10000 : false,
  });
  useEffect(() => {
    if (!directory) return;
    return onRunsChanged(() => void client.invalidateQueries({queryKey: ['task-runs', directory]}));
  }, [client, directory]);
  const refresh = useCallback(() => void client.invalidateQueries({queryKey}), [client, directory]);
  const error = query.error ? ipcErrorMessage(query.error, '无法读取任务记录') : '';
  return { runs: query.data ?? noRuns, error, refresh };
}
