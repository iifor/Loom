export interface Workspace {
  id: string;
  path: string;
  chat?: { agent: string; title: string } | null;
  conversationDeleted?: boolean;
  running?: boolean;
}

export interface Project {
  root: string;
  workspaces: Workspace[];
}

export interface Settings {
  revision: number;
  defaultWorker: string;
  parallelWorkers: number;
  stepTimeoutMinutes: number;
}

export interface ProposalStep {
  requires_approval?: boolean;
  agent: string;
  key: string;
  prompt: string;
  needs: string[];
}

export interface Proposal {
  id: string;
  request: string;
  reason: string;
  status: string;
  steps: ProposalStep[];
}

export interface Task {
  dispatch_order?: number | null;
  original_step?: string | null;
  requires_approval: boolean;
  agent: string;
  model?: string | null;
  effort?: string | null;
  key: string;
  state: string;
  prompt: string;
  needs: string[];
  workspace?: string;
  result?: string;
  step_kind?: 'agent' | 'command' | 'human' | 'expand';
  parent_key?: string | null;
  output_json?: string | null;
  routes?: string[];
}

export interface RunControl {
  phase: 'queued' | 'planning' | 'question' | 'running' | 'cancelling' | 'cancelled' | 'succeeded' | 'failed';
  legacy_free?: boolean;
  paused: boolean;
  revision: number;
  sequence: number;
  guidance: string;
  detail: string;
}

export interface Run {
  planned_steps?: string[];
  planned_agents?: Record<string, string>;
  delivery_files?: Record<string, string[]>;
  control?: RunControl;
  id: string;
  title: string;
  created_at: number;
  tasks: Task[];
  change?: Proposal;
  events: { topic: string; artifact?: string | null; artifacts?: string[] }[];
}

/** Mirrors the backend's `trace::Span`: one model call or one scheduling decision of a run. */
export interface Span {
  stepKey?: string | null;
  kind: 'model' | 'schedule';
  name: string;
  status: 'ok' | 'error';
  startedAt: number;
  elapsedMs?: number | null;
  agent?: string | null;
  model?: string | null;
  effort?: string | null;
  input?: string | null;
  output?: string | null;
  inputTokens?: number | null;
  outputTokens?: number | null;
  log?: string | null;
}
