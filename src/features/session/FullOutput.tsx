import { lazy, Suspense, useMemo, useState } from 'react';
import { Alert, Button, Collapse, Drawer, Empty, Input, Segmented, Spin, Tooltip } from 'antd';
import { useQuery } from '@tanstack/react-query';
import { invoke } from '@tauri-apps/api/core';
import { ArrowClockwiseIcon, ArrowLeftIcon, ArrowRightIcon, MagnifyingGlassIcon, WarningIcon } from '@phosphor-icons/react';
import { JsonView, defaultStyles } from 'react-json-view-lite';
import 'react-json-view-lite/dist/index.css';

const CodeEditor = lazy(() => import('../workspace/CodeEditor'));
// The library keeps its layout classes; colours come from theme tokens in session.css.
const jsonStyle: typeof defaultStyles = {
  ...defaultStyles, container: 'json-view', label: 'json-label', stringValue: 'json-string', numberValue: 'json-number',
  booleanValue: 'json-literal', nullValue: 'json-literal', undefinedValue: 'json-literal', otherValue: 'json-literal', punctuation: 'json-punct',
};

type Direction = 'sent' | 'received' | 'stderr' | 'note';
interface Entry { key: number; direction: Direction; line: string; json?: Record<string, any>; name: string; summary: string; error: boolean }
const directions: Record<string, Direction> = { '→ ': 'sent', '← ': 'received', '! ': 'stderr' };
const icons = { sent: ArrowRightIcon, received: ArrowLeftIcon, stderr: WarningIcon, note: WarningIcon };

// The backend writes one message per line, prefixed with its direction: JSON-RPC for ACP agents,
// typed JSON events (`type`) for CLIs driven in print mode.
function parse(text: string): Entry[] {
  const requests = new Map<unknown, string>();
  return text.split('\n').filter(Boolean).map((raw, key) => {
    const direction = directions[raw.slice(0, 2)] ?? 'note';
    const line = direction === 'note' ? raw : raw.slice(2);
    let json: Record<string, any> | undefined;
    try { const value = JSON.parse(line); if (value && typeof value === 'object') json = value; } catch { /* stderr and notes are plain text */ }
    if (!json) return { key, direction, line, name: direction === 'stderr' ? 'stderr' : '', summary: line, error: false };
    if (json.method && json.id !== undefined) requests.set(json.id, json.method);
    const update = json.params?.update;
    const summary = json.error?.message ?? (update
      ? [update.sessionUpdate, update.title ?? update.content?.text].filter(Boolean).join(' · ')
      : json.method ? '' : json.type ? json.item?.type ?? json.subtype ?? '' : '结果');
    return { key, direction, line, json, name: json.method ?? requests.get(json.id) ?? json.type ?? '响应', summary, error: !!json.error };
  });
}

function Messages({ entries }: { entries: Entry[] }) {
  const [query, setQuery] = useState('');
  const needle = query.trim().toLowerCase();
  const shown = needle ? entries.filter(entry => entry.line.toLowerCase().includes(needle)) : entries;
  return <>
    <Input className="output-search" allowClear autoFocus placeholder="搜索消息" prefix={<MagnifyingGlassIcon aria-hidden="true"/>}
      suffix={needle && <span className="output-count">{shown.length} / {entries.length}</span>} value={query} onChange={e => setQuery(e.target.value)}/>
    <div className="output-list">
      {shown.length === 0 ? <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="没有匹配的消息"/>
        : <Collapse ghost size="small" items={shown.map(entry => {
          const Icon = icons[entry.direction];
          return { key: entry.key, showArrow: false, collapsible: entry.json ? undefined : 'disabled',
            label: <span className="output-row" data-direction={entry.direction} data-error={entry.error || undefined}>
              <Icon aria-label={entry.direction === 'sent' ? '发送' : entry.direction === 'received' ? '收到' : '输出'}/>
              {entry.name && <code>{entry.name}</code>}<span className="output-summary">{entry.summary}</span>
            </span>,
            children: entry.json && <JsonView data={entry.json} style={jsonStyle} shouldExpandNode={level => level < 3}/> };
        })}/>}
    </div>
  </>;
}

/** The full ACP exchange of one reply; without `log` it is the reply still in progress, re-read on demand.
 *  Given `text`, it shows that stream as is, such as a traced model call's events. */
export function FullOutput({ workspace, log, text, open, onClose }: { workspace?: string; log?: string; text?: string; open: boolean; onClose: () => void }) {
  const [view, setView] = useState<'messages' | 'raw'>('messages');
  // The command rejects with the backend's message as a plain string.
  const output = useQuery<string, unknown>({
    queryKey: ['turn_log', workspace, log ?? null],
    queryFn: () => invoke<string>('turn_log', { workspace, log: log ?? null }),
    enabled: open && text === undefined, staleTime: log ? Infinity : 0,
  });
  const data = text ?? output.data;
  const entries = useMemo(() => parse(data ?? ''), [data]);
  return <Drawer open={open} onClose={onClose} title="完整输出" size="large" destroyOnHidden classNames={{ body: 'process-output' }}
    extra={<>
      <Segmented size="small" value={view} onChange={setView} options={[{ value: 'messages', label: '消息' }, { value: 'raw', label: '原始文本' }]}/>
      {!log && text === undefined && <Tooltip title="刷新"><Button type="text" aria-label="刷新完整输出" icon={<ArrowClockwiseIcon/>}
        loading={output.isFetching} onClick={() => void output.refetch()}/></Tooltip>}
    </>}>
    {output.isError ? <Alert type="warning" title={typeof output.error === 'string' ? output.error : '无法读取完整输出'}/>
      : data === undefined ? <Spin/>
      : view === 'messages' ? <Messages entries={entries}/>
      : <Suspense fallback={<Spin/>}>
        <CodeEditor readOnly doc={{ path: 'turn.log', original: data, text: data, version: output.dataUpdatedAt }} change={() => {}}/>
      </Suspense>}
  </Drawer>;
}
