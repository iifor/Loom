import { useCallback } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { invoke } from '@tauri-apps/api/core';
import { proposalOpen, type Proposal } from './ProposalPanel';

export interface Task {
  dispatch_order?:number | null; original_step?:string | null; requires_approval:boolean; agent: string;
  model?: string | null; effort?: string | null; key: string; state: string; prompt: string; needs: string[];
  workspace?: string; result?: string;
  step_kind?: 'agent' | 'command' | 'human' | 'expand';
  parent_key?: string | null;
  output_json?: string | null;
  routes?: string[];
}
export interface RunControl {
  phase: 'queued'|'planning'|'question'|'running'|'cancelling'|'cancelled'|'succeeded'|'failed';
  legacy_free?:boolean; paused:boolean; revision:number; sequence:number; guidance:string; detail:string;
}
export const inQueue = (run:Run) => !!run.control && !['cancelled','succeeded','failed'].includes(run.control.phase);
export const isHumanWaiting = (task: Task) =>
  task.step_kind === 'human' && (task.state === 'ready' || task.state === 'awaiting_approval');
export interface Run { planned_steps?:string[]; planned_agents?:Record<string,string>; delivery_files?:Record<string,string[]>; control?:RunControl; id: string; title: string; created_at: number; tasks: Task[]; change?: Proposal; events: {topic:string;artifact?:string | null; artifacts?:string[]}[] }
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

export const agentNames: Record<string, string> = { codex: 'Codex', claude: 'Claude', antigravity: 'Antigravity' };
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
    queryFn: () => invoke<Run[]>('list_task_runs', {directory}),
    enabled: !!directory,
    // Poll only while something can still change; a failed read waits for an explicit refresh.
    refetchInterval: ({state}) => state.status !== 'error' && state.data && active(state.data) ? 1200 : false,
  });
  const refresh = useCallback(() => void client.invalidateQueries({queryKey}), [client, directory]);
  const error = query.error ? (typeof query.error === 'string' ? query.error : '无法读取任务记录') : '';
  return { runs: query.data ?? noRuns, error, refresh };
}
