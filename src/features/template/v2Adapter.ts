import { stringify } from 'yaml';
import type { Step, Template, V2FlowSpec, V2RouteAction, V2StepSpec } from './types';

function extractReturn(routes?: Record<string, V2RouteAction>): Step['on_return'] {
  if (!routes) return undefined;
  for (const [key, value] of Object.entries(routes)) {
    if (value.action === 'return') {
      return {
        target: value.target,
        max_returns: value.max,
        failure: key,
        code_base: value.code_base,
      };
    }
  }
  return undefined;
}

function extractSuccessVerdict(routes?: Record<string, V2RouteAction>): string | undefined {
  if (!routes) return undefined;
  for (const [key, value] of Object.entries(routes)) {
    if (value.action === 'next') return key;
  }
  return undefined;
}

export function fromV2Spec(spec: V2FlowSpec): Template {
  return {
    version: 2,
    name: spec.name,
    description: spec.description,
    forbidden_paths: spec.forbidden_paths,
    steps: spec.steps.map(step => {
      const {
        key,
        kind,
        needs,
        agent,
        model,
        effort,
        prompt,
        read_only,
        run,
        requires_approval,
        routes,
        ...rest
      } = step;
      const verdict = extractSuccessVerdict(routes);
      const onReturn = extractReturn(routes);
      return {
        key,
        kind,
        agent: agent ?? (kind === 'agent' ? 'codex' : kind),
        model: model ?? undefined,
        effort: effort ?? undefined,
        prompt: prompt ?? '',
        run,
        needs: needs ?? [],
        requires_approval: !!requires_approval,
        output: { read_only: !!read_only, verdict },
        on_return: onReturn,
        v2Extra: { ...rest, routes },
      };
    }),
  };
}

export function toV2Spec(template: Template): V2FlowSpec {
  const steps: V2StepSpec[] = template.steps.map(step => {
    const kind = step.kind ?? 'agent';
    const extra = step.v2Extra ?? {};
    // Preserve non-next/non-return routes (e.g., wait_human_reply, stop, secondary returns) while applying edits.
    const preservedRoutes: Record<string, V2RouteAction> = {};
    if (extra.routes) {
      let skippedPrimaryReturn = false;
      let skippedPrimaryNext = false;
      for (const [k, v] of Object.entries(extra.routes)) {
        if (v.action === 'next' && !skippedPrimaryNext) {
          skippedPrimaryNext = true;
          continue;
        }
        if (v.action === 'return' && !skippedPrimaryReturn) {
          skippedPrimaryReturn = true;
          continue;
        }
        preservedRoutes[k] = v;
      }
    }
    const routes: Record<string, V2RouteAction> = { ...preservedRoutes };
    const successKey = step.output?.verdict?.trim();
    if (successKey) {
      routes[successKey] = { action: 'next' };
    } else if (Object.keys(routes).length > 0 || step.on_return) {
      routes[kind === 'human' ? 'APPROVE' : 'DONE'] = { action: 'next' };
    }
    if (step.on_return?.target) {
      const failKey = step.on_return.failure?.trim() || (kind === 'human' ? 'REWORK' : 'RETURN');
      routes[failKey] = {
        action: 'return',
        target: step.on_return.target,
        max: Math.max(1, Math.min(5, step.on_return.max_returns || 2)),
        code_base: step.on_return.code_base ?? 'keep',
      };
    }

    const out: V2StepSpec = {
      key: step.key,
      kind,
      ...(step.needs.length ? { needs: step.needs } : {}),
    };
    if (kind === 'agent') {
      out.agent = step.agent;
      if (step.model) out.model = step.model;
      if (step.effort) out.effort = step.effort;
      if (step.output?.read_only) out.read_only = true;
      if (extra.contract) out.contract = extra.contract;
      if (extra.strict_scope) out.strict_scope = true;
      out.prompt = step.prompt.trim();
    } else if (kind === 'command') {
      out.run = (step.run ?? '').trim();
      if (extra.timeout_seconds) out.timeout_seconds = extra.timeout_seconds;
    } else if (kind === 'human') {
      if (extra.notify?.length) out.notify = extra.notify;
      if (step.prompt.trim()) out.prompt = step.prompt.trim();
    } else if (kind === 'expand') {
      if (extra.from) out.from = extra.from;
      if (extra.mode) out.mode = extra.mode;
      if (extra.subflow?.length) out.subflow = extra.subflow;
    }
    if (step.requires_approval) out.requires_approval = true;
    if (Object.keys(routes).length) out.routes = routes;
    return out;
  });

  const spec: V2FlowSpec = {
    version: 2,
    name: template.name.trim() || '未命名流程',
    steps,
  };
  if (template.description?.trim()) spec.description = template.description.trim();
  if (template.forbidden_paths?.length) spec.forbidden_paths = template.forbidden_paths;
  return spec;
}

export function toV2Yaml(template: Template): string {
  return stringify(toV2Spec(template), { lineWidth: 120 });
}
