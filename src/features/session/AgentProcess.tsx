import { useState, type ComponentType } from 'react';
import { Alert, Button, Collapse, Space, Statistic, Timeline, Tooltip, type TimelineProps } from 'antd';
import { invoke } from '@tauri-apps/api/core';
import {
  ArrowsLeftRightIcon, ChatTextIcon, CheckCircleIcon, CircleDashedIcon, CircleIcon, FileTextIcon, GlobeIcon,
  InfoIcon, LightbulbIcon, ListChecksIcon, MagnifyingGlassIcon, PencilSimpleIcon, TerminalWindowIcon, TrashIcon, WrenchIcon, type IconProps,
} from '@phosphor-icons/react';
import { Markdown } from '../../shared/Markdown';
import { FullOutput } from './FullOutput';

// Mirrors the backend's `acp::Step`: one visible piece of the agent's work, in the order it happened.
export type Step =
  | { type: 'thought'; text: string }
  | { type: 'message'; text: string }
  | { type: 'tool'; id: string; title: string; tool: string; status: string; detail?: string | null }
  | { type: 'plan'; items: { text: string; status: string }[] }
  | { type: 'notice'; text: string };
export interface PermissionAsk { title: string; tool: string; options: { id: string; name: string; kind: string }[] }
export interface LiveTurn { startedAt: number; steps: Step[]; permission?: PermissionAsk | null }
export interface TokenUsage { total: number; input: number; output: number; thought?: number; cachedRead?: number }

const toolIcons: Record<string, ComponentType<IconProps>> = {
  read: FileTextIcon, edit: PencilSimpleIcon, delete: TrashIcon, move: ArrowsLeftRightIcon, search: MagnifyingGlassIcon,
  execute: TerminalWindowIcon, think: LightbulbIcon, fetch: GlobeIcon,
};
const planIcons: Record<string, ComponentType<IconProps>> = { completed: CheckCircleIcon, in_progress: CircleDashedIcon };
// Inline so the timer reads as part of the summary line rather than as a headline number.
const timerText = { fontSize: 'inherit', lineHeight: 'inherit', color: 'inherit', fontVariantNumeric: 'tabular-nums' } as const;
// Steps sit close together, like lines of a log, and the summary row is no taller than its text.
const stepLayout = { item: { minHeight: 0, paddingBottom: 'var(--pc-space-sm)' }, itemContent: { color: 'var(--pc-muted)', fontSize: 'var(--pc-font-caption)' } } as const;
const processLayout = { header: { padding: '2px 0', alignItems: 'center' }, body: { padding: '6px 0 0' } } as const;
const tokens = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 });
const exact = new Intl.NumberFormat('zh-CN');
// A fence longer than any backtick run in the output, so the output can never close it early.
const fence = (text: string) => '`'.repeat(Math.max(3, ...[...text.matchAll(/`+/g)].map(run => run[0].length + 1)));
// Commands and tool output render as the same compact code block, highlighted by the Markdown pipeline.
function CodeOutput({ text, language, failed }: { text: string; language: string; failed?: boolean }) {
  const marks = fence(text);
  return <div className="process-code" data-failed={failed || undefined}><Markdown text={marks + language + '\n' + text + '\n' + marks}/></div>;
}
const duration = (ms: number) => {
  const s = Math.max(1, Math.round(ms / 1000));
  return s < 60 ? s + ' 秒' : Math.floor(s / 60) + ' 分 ' + (s % 60) + ' 秒';
};

function stepItem(step: Step, live: boolean, key: number): NonNullable<TimelineProps['items']>[number] {
  switch (step.type) {
    case 'thought': return { key, icon: <LightbulbIcon/>, content: <Markdown className="process-thought" text={step.text}/> };
    case 'message': return { key, icon: <ChatTextIcon/>, content: <Markdown text={step.text}/> };
    case 'notice': return { key, icon: <InfoIcon/>, content: <span className="process-notice">{step.text}</span> };
    case 'plan': return { key, icon: <ListChecksIcon/>, content: <ul className="process-plan">{step.items.map((item, i) => {
      const Icon = planIcons[item.status] ?? CircleIcon;
      return <li key={i} data-status={item.status}><Icon aria-hidden="true"/>{item.text}</li>;
    })}</ul> };
    case 'tool': {
      const Icon = toolIcons[step.tool] ?? WrenchIcon;
      const failed = step.status === 'failed';
      const running = live && (step.status === 'pending' || step.status === 'in_progress');
      // A custom icon would hide the spinner, so a running tool shows only the spinner.
      const item = { key, loading: running, icon: running ? undefined : <Icon/> };
      // A command reads like a terminal session: the prompt line, then what it printed.
      if (step.tool === 'execute') {
        const session = '$ ' + step.title + (step.detail ? '\n' + step.detail.replace(/\n$/, '') : '');
        return { ...item, content: <CodeOutput text={session} language="shell" failed={failed}/> };
      }
      return { ...item,
        content: <>
          <span className="process-tool" data-failed={failed || undefined}>{step.title}</span>
          {step.detail && <CodeOutput text={step.detail.replace(/\n$/, '')} language="text"/>}
        </> };
    }
  }
}

/** How a reply came about: a one-line summary that opens onto its steps, live while `live` is given. */
export function AgentProcess({ workspace, steps, elapsedMs, log, usage, live }: {
  workspace: string; steps: Step[]; elapsedMs?: number | null; log?: string | null; usage?: TokenUsage | null; live?: LiveTurn;
}) {
  const [output, setOutput] = useState(false);
  const spent = usage && <Tooltip title={[['输入', usage.input], ['缓存读取', usage.cachedRead], ['输出', usage.output], ['思考', usage.thought]]
    .filter(([, n]) => n != null).map(([name, n]) => name + ' ' + exact.format(n as number)).join(' · ')}>
    <span className="process-count">{tokens.format(usage.total)} tokens</span>
  </Tooltip>;
  const count = <>{steps.length > 0 && <span className="process-count">{steps.length} 步</span>}{spent}</>;
  const summary = live
    ? <>思考中<Statistic.Timer type="countup" value={live.startedAt} format="m:ss" className="process-timer" styles={{ content: timerText }}/>{count}</>
    : <>{elapsedMs != null ? '思考了 ' + duration(elapsedMs) : '工作过程'}{count}</>;
  const items = steps.map((step, i) => stepItem(step, !!live, i));
  // A trailing spinner keeps showing that the agent is still at work between steps.
  if (live && !items.some(item => item.loading)) items.push({ key: 'waiting', loading: true, content: null });
  return <>
    <Collapse ghost size="small" className="agent-process" styles={processLayout} defaultActiveKey={live ? ['process'] : []}
      collapsible={steps.length || live ? 'header' : 'disabled'}
      items={[{ key: 'process', label: <span className="process-summary">{summary}</span>,
        showArrow: steps.length > 0 || !!live,
        extra: (live || log) && <Tooltip title="完整输出"><Button type="text" size="small" aria-label="完整输出" icon={<TerminalWindowIcon/>}
          onClick={event => { event.stopPropagation(); setOutput(true); }}/></Tooltip>,
        children: <Timeline className="process-steps" styles={stepLayout} items={items}/> }]}/>
    <FullOutput workspace={workspace} log={live ? undefined : log ?? undefined} open={output} onClose={() => setOutput(false)}/>
  </>;
}

/** The agent's request to go beyond its mode, answered right in the conversation. */
export function PermissionCard({ workspace, ask, onAnswered }: { workspace: string; ask: PermissionAsk; onAnswered: () => void }) {
  const [busy, setBusy] = useState<string | null>();
  const allow = ask.options.find(o => o.kind === 'allow_once') ?? ask.options.find(o => o.kind.startsWith('allow'));
  const reject = ask.options.find(o => o.kind === 'reject_once') ?? ask.options.find(o => o.kind.startsWith('reject'));
  async function reply(option: string | null) {
    setBusy(option);
    try { await invoke('answer_permission', { workspace, option }); }
    catch { /* Already answered or the turn ended; the next poll shows which. */ }
    finally { setBusy(undefined); onAnswered(); }
  }
  return <Alert type="warning" showIcon className="permission-card" title={ask.title}
    action={<Space>
      <Button size="small" disabled={busy !== undefined} loading={busy === (reject?.id ?? null)} onClick={() => reply(reject?.id ?? null)}>拒绝</Button>
      {allow && <Button size="small" type="primary" disabled={busy !== undefined} loading={busy === allow.id}
        onClick={() => reply(allow.id)}>{allow.kind === 'allow_once' ? '允许本次' : allow.name}</Button>}
    </Space>}/>;
}
