import { invokeCommand } from './client';
import type { Project, Run, Settings, Span, Workspace } from './types';
import type { SavedDynamicFlow, V2FlowSpec } from '../features/template/types';
import type { Instruction } from '../features/instruction/instructions';

export const agentApi = {
  detect: <T>(force = false) => invokeCommand<T>('detect_agents', { force }),
  listModels: <T>(agent: string) => invokeCommand<T>('list_agent_models', { agent }),
};

export const settingsApi = {
  get: () => invokeCommand<Settings>('get_workbench_settings'),
  save: (value: Settings) => invokeCommand<Settings>('save_workbench_settings', { value }),
};

export const workspaceApi = {
  inspect: (directory: string) => invokeCommand<Project>('project_workspaces', { directory }),
  create: (directory: string) => invokeCommand<Workspace>('new_workspace', { directory }),
};

export const sessionApi = {
  view: <T>(workspace: string) => invokeCommand<T>('session_view', { workspace }),
  sendTurn: (params: {
    directory: string;
    workspace: string;
    prompt: string;
    worker: string;
    model: string | null;
    effort: string | null;
    permission: string;
  }) => invokeCommand<void>('send_turn', params),
  cancelTurn: (workspace: string) => invokeCommand<void>('cancel_turn', { workspace }),
  answerPermission: (workspace: string, option: string | null) =>
    invokeCommand<void>('answer_permission', { workspace, option }),
  turnLog: (workspace: string | undefined, log: string | null) =>
    invokeCommand<string>('turn_log', { workspace, log }),
  deleteConversation: (directory: string, workspace: string) =>
    invokeCommand<Workspace>('delete_workspace_conversation', { directory, workspace }),
  newFreeChat: (params: {
    directory: string;
    prompt: string;
    worker: string;
    independentWorktree: boolean;
    model: string | null;
    effort: string | null;
    permission: string;
  }) => invokeCommand<Workspace>('new_free_chat', params),
};

export const runApi = {
  list: (directory: string) => invokeCommand<Run[]>('list_task_runs', { directory }),
  delete: (directory: string, run: string) => invokeCommand<void>('delete_task_run', { directory, run }),
  enqueueDynamic: (directory: string, request: string, flow: V2FlowSpec | null) =>
    invokeCommand<string>('enqueue_dynamic_flow', { directory, request, flow }),
  resolveHumanStep: (params: {
    directory: string;
    run: string;
    stepKey: string;
    status: string;
    feedback: string | null;
    data: unknown;
  }) => invokeCommand<void>('resolve_human_step', params),
  queueNext: (directory: string, run: string, request: string | null) =>
    invokeCommand<string>('queue_next_task', { directory, run, request }),
  control: (directory: string, run: string, action: string, text: string | null) =>
    invokeCommand<void>('control_task', { directory, run, action, text }),
  decideStep: (directory: string, run: string, key: string, allow: boolean) =>
    invokeCommand<void>('decide_step', { directory, run, key, allow }),
  requestChange: (directory: string, run: string, request: string | null) =>
    invokeCommand<void>('request_change', { directory, run, request }),
  resolveChange: (directory: string, run: string, id: string | undefined, accept: boolean) =>
    invokeCommand<void>('resolve_change', { directory, run, id, accept }),
  trace: (run: string) => invokeCommand<Span[]>('run_trace', { run }),
};

export const flowApi = {
  list: () => invokeCommand<SavedDynamicFlow[]>('list_dynamic_flows'),
  save: (id: string, yaml: string) => invokeCommand<SavedDynamicFlow>('save_dynamic_flow', { id, yaml }),
  delete: (id: string) => invokeCommand<void>('delete_dynamic_flow', { id }),
  reset: (id: string) => invokeCommand<SavedDynamicFlow>('reset_dynamic_flow', { id }),
  listInstructions: () => invokeCommand<Instruction[]>('list_instructions'),
  saveInstruction: (instruction: Instruction) => invokeCommand<Instruction[]>('save_instruction', { instruction }),
};
