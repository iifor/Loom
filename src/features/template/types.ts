import type { InstructionSource } from '../instruction/instructions';

export type V2StepKind = 'agent' | 'command' | 'human' | 'expand';

export type V2RouteAction =
  | { action: 'next' }
  | { action: 'wait_human_reply' }
  | { action: 'stop' }
  | { action: 'return'; target: string; max: number; code_base?: 'keep' | 'reset' };

export interface V2StepSpec {
  key: string;
  kind: V2StepKind;
  needs?: string[];
  agent?: string;
  model?: string | null;
  effort?: string | null;
  prompt?: string;
  read_only?: boolean;
  contract?: string;
  strict_scope?: boolean;
  run?: string;
  timeout_seconds?: number;
  notify?: string[];
  from?: string;
  mode?: 'sequential' | 'dag';
  subflow?: V2StepSpec[];
  routes?: Record<string, V2RouteAction>;
  requires_approval?: boolean;
}

export interface V2FlowSpec {
  version: number;
  name: string;
  description?: string;
  forbidden_paths?: string[];
  steps: V2StepSpec[];
}

export interface SavedDynamicFlow {
  id: string;
  builtIn: boolean;
  yaml: string;
  spec: V2FlowSpec;
}

export interface StepOutput {
  artifact?: string;
  topic?: string;
  verdict?: string;
  read_only?: boolean;
}

export interface Step {
  requires_approval?: boolean;
  kind?: V2StepKind;
  agent: string;
  model?: string | null;
  effort?: string | null;
  key: string;
  prompt: string;
  run?: string;
  instructions?: InstructionSource[];
  needs: string[];
  output?: StepOutput;
  pending_failure?: string;
  on_return?: { target: string; max_returns: number; failure?: string; code_base?: 'keep' | 'reset' };
  /** Preserves advanced v2 fields (contract, subflow, extra routes, notify, etc.) across visual edits. */
  v2Extra?: Partial<V2StepSpec>;
}

export interface Process {
  name: string;
  prompt: string;
  instructions?: InstructionSource[];
  output?: StepOutput;
  failure?: string;
}

export interface Template {
  version: number;
  name: string;
  description?: string;
  forbidden_paths?: string[];
  steps: Step[];
  subscription?: boolean;
}

export interface DefaultFlow {
  template: Template;
  custom: boolean;
  builtIn: Template;
}

export const defaultFlowKey = ['default-flow'];
export const dynamicFlowsKey = ['dynamic-flows'];
