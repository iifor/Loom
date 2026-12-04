import { useMemo, useState } from 'react';
import { Alert, Button, Drawer, Empty, Segmented, Select, Spin, Tabs, Timeline, Tooltip, Typography, type TimelineProps } from 'antd';
import { useQuery } from '@tanstack/react-query';
import { invoke } from '@tauri-apps/api/core';
import { ArrowClockwiseIcon, GearSixIcon, TerminalWindowIcon } from '@phosphor-icons/react';
import { AgentGlyph } from '../agent/AgentMark';
import { FullOutput } from '../session/FullOutput';
import { Markdown } from '../../shared/Markdown';
import { agentNames } from './useTaskRuns';

// Mirrors the backend's `trace::Span`: one model call or one scheduling decision of a run.
export interface Span {
  stepKey?: string | null; kind: 'model' | 'schedule'; name: string; status: 'ok' | 'error';
  startedAt: number; elapsedMs?: number | null; agent?: string | null; model?: string | null; effort?: string | null;
  input?: string | null; output?: string | null; inputTokens?: number | null; outputTokens?: number | null; log?: string | null;
}
type Kind = 'all' | Span['kind'];

const tokens = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 });
const clock = (ms: number) => {
  const s = Math.max(0, Math.round(ms / 1000));
  return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
};
// Steps sit close together, like lines of a log.
const itemLayout = { item: { minHeight: 0, paddingBottom: 'var(--pc-space-md)' } } as const;

function ModelDetail({ span, showLog }: { span: Span; showLog: () => void }) {
  return <Tabs size="small" className="trace-detail" items={[
    { key: 'input', label: '输入', children: <Typography.Paragraph className="trace-text" copyable={!!span.input}>{span.input || '—'}</Typography.Paragraph> },
    { key: 'output', label: '输出', children: span.status === 'error'
      ? <Alert type="error" title={span.output || '—'}/>
      : <Markdown className="step-result" text={span.output || '—'}/> },
  ]} tabBarExtraContent={span.log && <Button type="text" size="small" icon={<TerminalWindowIcon/>} onClick={showLog}>事件流</Button>}/>;
}

function SpanItem({ span, origin, total, showLog }: { span: Span; origin: number; total: number; showLog: (span: Span) => void }) {
  const [open, setOpen] = useState(false);
  const model = span.kind === 'model';
  const facts = [
    span.stepKey,
    model && [agentNames[span.agent ?? ''] ?? span.agent, span.model, span.effort].filter(Boolean).join(' / '),
    span.elapsedMs != null && clock(span.elapsedMs),
    span.inputTokens != null && `${tokens.format(span.inputTokens)} → ${tokens.format(span.outputTokens ?? 0)} tokens`,
  ].filter(Boolean);
  // Where the call sat in the run: offset and length as shares of the whole run, drawn on one shared axis.
  const bar = model && total > 0 ? { insetInlineStart: 100 * (span.startedAt - origin) / total + '%', width: Math.max(0.5, 100 * (span.elapsedMs ?? 0) / total) + '%' } : undefined;
  return <div className="trace-item" data-status={span.status}>
    <button type="button" className="trace-head" aria-expanded={model ? open : undefined} disabled={!model} onClick={() => setOpen(!open)}>
      <span className="trace-offset">+{clock(span.startedAt - origin)}</span>
      <strong>{span.name}</strong>
      {facts.map((fact, i) => <span key={i} className="trace-fact">{fact}</span>)}
    </button>
    {bar && <div className="trace-track" aria-hidden="true"><span style={bar}/></div>}
    {!model && span.output && <Typography.Paragraph className="trace-text" ellipsis={{ rows: 2, expandable: 'collapsible' }}>{span.output}</Typography.Paragraph>}
    {model && open && <ModelDetail span={span} showLog={() => showLog(span)}/>}
  </div>;
}

/** Everything a run did, in order: each model call with what it was sent and returned, and each scheduling decision. */
export function RunTrace({ run, live, open, onClose }: { run: string; live: boolean; open: boolean; onClose: () => void }) {
  const [kind, setKind] = useState<Kind>('all');
  const [step, setStep] = useState<string | null>(null);
  const [log, setLog] = useState<Span>();
  // The command rejects with the backend's message as a plain string.
  const trace = useQuery<Span[], unknown>({
    queryKey: ['run_trace', run],
    queryFn: () => invoke<Span[]>('run_trace', { run }),
    enabled: open, refetchInterval: open && live ? 2000 : false,
  });
  const spans = trace.data ?? [];
  const steps = useMemo(() => [...new Set(spans.map(s => s.stepKey).filter((k): k is string => !!k))], [spans]);
  const shown = spans.filter(s => (kind === 'all' || s.kind === kind) && (!step || s.stepKey === step));
  const origin = spans[0]?.startedAt ?? 0;
  const end = Math.max(origin, ...spans.map(s => s.startedAt + (s.elapsedMs ?? 0)));
  const calls = spans.filter(s => s.kind === 'model');
  const sum = (pick: (s: Span) => number | null | undefined) => calls.reduce((n, s) => n + (pick(s) ?? 0), 0);
  const items: TimelineProps['items'] = shown.map((span, i) => ({
    key: i,
    color: span.status === 'error' ? 'red' : span.kind === 'model' ? 'blue' : 'gray',
    icon: span.kind === 'model' ? <AgentGlyph agent={span.agent ?? ''}/> : <GearSixIcon/>,
    content: <SpanItem span={span} origin={origin} total={end - origin} showLog={setLog}/>,
  }));
  return <Drawer open={open} onClose={onClose} title="运行追踪" size="large" destroyOnHidden
    extra={<Tooltip title="刷新"><Button type="text" aria-label="刷新运行追踪" icon={<ArrowClockwiseIcon/>}
      loading={trace.isFetching} onClick={() => void trace.refetch()}/></Tooltip>}>
    {trace.isError ? <Alert type="warning" title={typeof trace.error === 'string' ? trace.error : '无法读取运行追踪'}/>
      : trace.data === undefined ? <Spin/>
      : spans.length === 0 ? <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="这次运行还没有追踪记录"/>
      : <>
        <div className="trace-toolbar">
          <Segmented size="small" value={kind} onChange={setKind}
            options={[{ value: 'all', label: '全部' }, { value: 'model', label: '模型调用' }, { value: 'schedule', label: '调度' }]}/>
          {steps.length > 0 && <Select size="small" allowClear placeholder="全部步骤" value={step} onChange={value => setStep(value ?? null)}
            options={steps.map(key => ({ value: key, label: key }))} popupMatchSelectWidth={false}/>}
          <span className="trace-total">
            {calls.length} 次调用 · {clock(end - origin)} · {tokens.format(sum(s => s.inputTokens))} → {tokens.format(sum(s => s.outputTokens))} tokens
          </span>
        </div>
        {items.length ? <Timeline className="trace-timeline" styles={itemLayout} items={items}/>
          : <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="没有符合条件的记录"/>}
      </>}
    <FullOutput text={log?.log ?? undefined} open={!!log} onClose={() => setLog(undefined)}/>
  </Drawer>;
}
