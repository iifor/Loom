import { useContext, useState } from 'react';
import { Dropdown, Input, Slider, Tooltip, type MenuProps } from 'antd';
import { ArrowClockwiseIcon, CaretDownIcon, CheckIcon, MagnifyingGlassIcon, QuestionIcon } from '@phosphor-icons/react';
import { agentApi, isTauri } from '../../api';
import { useQuery } from '@tanstack/react-query';
import { AgentInventory } from './AgentPicker';
import { AgentGlyph } from './AgentMark';
import { agentNames } from '../../shared/agents';
import './agent.css';

interface ModelOption { id: string; name: string; efforts: string[]; defaultEffort?: string | null }
interface AgentModels { models: ModelOption[]; efforts: string[] }
export interface Tuning { model?: string; effort?: string }

export const effortNames: Record<string, string> = {
  minimal:'最低', low:'低', medium:'中', high:'高', xhigh:'超高', max:'最高', ultra:'极限',
};
// Our own wording for each level; CLIs describe them in English, if at all.
const effortHelp: Record<string, string> = {
  '':'使用 CLI 自己配置的等级', minimal:'几乎不推理，最快', low:'快速作答，轻量推理', medium:'速度与深度兼顾，适合日常任务',
  high:'推理更深，适合复杂问题', xhigh:'推理更充分，适合疑难问题', max:'推理最深，最慢也最耗额度', ultra:'最深推理，可能自动拆分子任务',
};
const storageKey = (agent: string) => 'ifor-workbench.tuning/' + agent;
const modelsPrefix = 'ifor-workbench.models/';
const modelsKey = (agent: string) => modelsPrefix + agent;
// Lists change only when a CLI updates, so a stored copy is reused for a day and refreshed in the background after that.
const MODELS_FRESH = 24 * 60 * 60_000;

const modelsCache = new Map<string, { at: number; data: AgentModels } | null>();

export function clearModelsCache() {
  modelsCache.clear();
  try {
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const key = localStorage.key(i);
      if (key?.startsWith(modelsPrefix)) localStorage.removeItem(key);
    }
  } catch { /* Ignore storage errors. */ }
}

function storedModels(agent: string): { at: number; data: AgentModels } | undefined {
  if (modelsCache.has(agent)) return modelsCache.get(agent) ?? undefined;
  try {
    const stored = JSON.parse(localStorage.getItem(modelsKey(agent)) ?? 'null');
    const valid = stored && Array.isArray(stored.data?.models) ? stored : null;
    modelsCache.set(agent, valid);
    return valid ?? undefined;
  } catch {
    modelsCache.set(agent, null);
    return undefined;
  }
}

export function savedTuning(agent: string): Tuning {
  try { return JSON.parse(localStorage.getItem(storageKey(agent)) ?? '{}') ?? {}; }
  catch { return {}; }
}

// The last model and effort used with each CLI; a new conversation starts from it.
// `update` can write another CLI's choice, for when picking a model there also switches to that CLI.
export function useTuning(agent: string) {
  const [all, setAll] = useState<Record<string, Tuning>>({});
  const tuning = all[agent] ?? savedTuning(agent);
  function update(next: Tuning, forAgent = agent) {
    setAll(current => ({...current, [forAgent]: next}));
    try { localStorage.setItem(storageKey(forAgent), JSON.stringify(next)); }
    catch { /* The choice still applies to this window. */ }
  }
  return [tuning, update] as const;
}

const effortLabelOf = (effort?: string) => effort ? effortNames[effort] ?? effort : '默认';

// One provider's second level: search, a scrolling model list and the effort slider pinned underneath.
// Its model list is read only once this panel opens, then kept locally (see MODELS_FRESH).
function ProviderPanel({ agent, tuning, configured, onChange }: {
  agent: string; tuning: Tuning; configured?: string | null; onChange: (tuning: Tuning) => void;
}) {
  const [typed, setTyped] = useState('');
  const stored = storedModels(agent);
  // Tauri commands reject with the backend's message string, not an Error.
  const list = useQuery<AgentModels, unknown>({
    queryKey:['agent-models', agent], enabled:isTauri(), staleTime:MODELS_FRESH, retry:false,
    initialData:stored?.data, initialDataUpdatedAt:stored?.at,
    queryFn:async () => {
      const data = await agentApi.listModels<AgentModels>(agent);
      const entry = {at:Date.now(), data};
      modelsCache.set(agent, entry);
      try { localStorage.setItem(modelsKey(agent), JSON.stringify(entry)); }
      catch { /* The list still serves this window. */ }
      return data;
    },
  });
  const models = list.data?.models ?? [];
  const current = models.find(model => model.id === tuning.model);
  // With "CLI 默认" the configured model runs, so its levels and default apply.
  const effective = current ?? models.find(model => model.id === (tuning.model ?? configured));
  const efforts = effective?.efforts.length ? effective.efforts : list.data?.efforts ?? ['low', 'medium', 'high', 'xhigh', 'max'];
  const recommended = effective?.defaultEffort;
  const query = typed.trim();
  const shown = query ? models.filter(model => (model.id + ' ' + model.name).toLowerCase().includes(query.toLowerCase())) : models;
  // A model typed by hand earlier is not in the detected list, but it is still the current choice.
  const extra = tuning.model && !current && !query ? [{id:tuning.model, name:tuning.model}] : [];
  const custom = query && !models.some(model => model.id === query) ? query : '';
  function pick(model?: string) {
    const next = models.find(item => item.id === model);
    const effort = tuning.effort && (!next?.efforts.length || next.efforts.includes(tuning.effort)) ? tuning.effort : undefined;
    onChange({model, effort});
    setTyped('');
  }
  const row = (key: string, label: string, selected: boolean, onClick: () => void) =>
    <button key={key} type="button" className="tuning-row" aria-pressed={selected} onClick={onClick}>
      <span>{label}</span>{selected && <CheckIcon size={14} weight="bold" aria-hidden="true"/>}
    </button>;
  const levels = ['', ...efforts];
  const at = Math.max(0, levels.indexOf(tuning.effort ?? ''));
  const help = <div className="tuning-help">
    <p>思考越深，回答越周全，但更慢、更耗额度。</p>
    <ul>{levels.map(effort => <li key={effort || 'default'} data-current={(tuning.effort ?? '') === effort || undefined}>
      <b>{effortLabelOf(effort)}</b><span>{effortHelp[effort] ?? ''}</span>
      {effort && effort === recommended && <em>推荐</em>}</li>)}</ul>
  </div>;
  const refreshed = list.dataUpdatedAt ? '上次 ' + new Date(list.dataUpdatedAt).toLocaleString() : '尚未读取';

  // Clicks and keys stay inside the panel so the menu neither closes nor steals arrow keys from the slider.
  return <div className="tuning-panel" onClick={event => event.stopPropagation()} onKeyDown={event => event.stopPropagation()}>
    <Input size="small" variant="filled" allowClear autoFocus prefix={<MagnifyingGlassIcon size={14} aria-hidden="true"/>}
      placeholder="搜索或输入模型名" aria-label="搜索或输入模型名" value={typed} onChange={event => setTyped(event.target.value)}
      // Enter takes the first match like any search box; the text becomes a custom model only when nothing matches.
      onPressEnter={() => { if (query) pick(shown.find(model => model.id === query)?.id ?? shown[0]?.id ?? query); }}/>
    <div className="tuning-group">
      <span>模型</span>
      {isTauri() && <Tooltip title={list.isFetching ? '正在刷新模型列表' : '刷新模型列表 · ' + refreshed}>
        <button type="button" className="tuning-icon" aria-label="刷新模型列表" disabled={list.isFetching}
          data-spinning={list.isFetching || undefined} onClick={() => void list.refetch()}>
          <ArrowClockwiseIcon size={14} aria-hidden="true"/></button>
      </Tooltip>}
    </div>
    <div className="tuning-models" role="group" aria-label="模型">
      {!query && row('default', 'CLI 默认', !tuning.model, () => pick(undefined))}
      {[...extra, ...shown].map(model => row(model.id, model.name, model.id === tuning.model, () => pick(model.id)))}
      {custom && row('custom', '使用「' + custom + '」', false, () => pick(custom))}
      {list.isFetching && !models.length && <div className="tuning-note">正在读取模型列表…</div>}
      {list.isError && <button type="button" className="tuning-row tuning-failed" onClick={() => void list.refetch()}
        title={typeof list.error === 'string' ? list.error : undefined}>
        <span>无法读取模型列表</span><small>重试</small><ArrowClockwiseIcon size={14} aria-hidden="true"/></button>}
    </div>
    <div className="tuning-effort">
      <div className="tuning-effort-head">
        <span>思考等级<Tooltip title={help} placement="left" classNames={{root:'tuning-help-tip'}}>
          <QuestionIcon className="tuning-help-icon" size={14} tabIndex={0} aria-label="思考等级说明"/></Tooltip></span>
        <strong>{effortLabelOf(tuning.effort)}</strong>
      </div>
      <Slider min={0} max={levels.length - 1} step={null} value={at} tooltip={{open:false}} aria-label="思考等级"
        onChange={index => onChange({...tuning, effort:levels[index] || undefined})}
        marks={Object.fromEntries(levels.map((effort, index) => [index, {label:<span data-recommended={effort && effort === recommended || undefined}
          title={effort === recommended ? '推荐' : undefined}>{effortLabelOf(effort)}</span>}]))}/>
    </div>
  </div>;
}

// First level lists the providers (CLIs); hovering or clicking one opens its models and effort.
// Choosing under another provider switches to it in the same step. Once a conversation is bound to a CLI,
// `locked` keeps the others visible but unavailable. The menu stays open while choosing; a click outside,
// Esc or the trigger closes it. `field` draws the trigger as a form control (in the step inspector).
export function TuningPicker({ agent, tuning, tuningOf = other => other === agent ? tuning : {}, onChange, locked, disabled, field, id }: {
  agent: string; tuning: Tuning; tuningOf?: (agent: string) => Tuning; onChange: (agent: string, tuning: Tuning) => void;
  locked?: boolean; disabled?: boolean; field?: boolean; id?: string;
}) {
  const inventory = useContext(AgentInventory);
  const [open, setOpen] = useState(false);
  const providers = inventory.filter(item => item.worker);
  if (!providers.some(item => item.id === agent)) providers.unshift({id:agent, name:agentNames[agent] ?? agent, path:'', worker:true, session:false});
  const stored = storedModels(agent)?.data.models ?? [];
  const configured = inventory.find(item => item.id === agent)?.configuredModel;
  const modelName = (id?: string | null) => stored.find(model => model.id === id)?.name ?? id;
  const modelLabel = modelName(tuning.model) ?? modelName(configured) ?? 'CLI 默认';
  const effortLabel = effortLabelOf(tuning.effort);
  const items: MenuProps['items'] = providers.map(provider => {
    const mine = provider.id === agent;
    const its = tuningOf(provider.id);
    const summary = mine ? [modelLabel, tuning.effort && effortLabel].filter(Boolean).join(' · ') : locked ? '对话中不可切换' : '';
    return {key:'agent:' + provider.id, disabled:locked && !mine, popupClassName:'tuning-menu tuning-sub',
      label:<span className="tuning-item" data-selected={mine || undefined}><AgentGlyph agent={provider.id}/>
        <span>{provider.name}</span>{summary && <small>{summary}</small>}
        {mine && <CheckIcon size={14} weight="bold" aria-hidden="true"/>}</span>,
      children:[{key:'panel:' + provider.id, style:{padding:0, background:'transparent', cursor:'default'},
        label:<ProviderPanel agent={provider.id} tuning={its} configured={provider.configuredModel}
          onChange={next => onChange(provider.id, next)}/>}]};
  });

  return <Dropdown open={open && !disabled} trigger={['click']} placement={field ? 'bottomLeft' : 'topRight'}
    // Choosing inside the menu keeps it open; only the trigger, a click outside or Esc closes it.
    onOpenChange={(next, info) => { if (next || info.source === 'trigger') setOpen(next); }}
    classNames={{root:'tuning-menu'}} menu={{items, triggerSubMenuAction:'hover', motion:{motionEnter:false, motionAppear:false, motionLeave:false}}}>
    <button type="button" id={id} className="toolbar-chip" data-field={field || undefined} disabled={disabled}
      aria-label={`Agent 与模型：${agentNames[agent] ?? agent}，${modelLabel}，思考等级${effortLabel}`}>
      {/* As a form field it answers "which Agent" first; in the toolbar the Agent is already implied by the conversation. */}
      <AgentGlyph agent={agent}/>{field && <span className="toolbar-chip-main">{agentNames[agent] ?? agent}</span>}
      <span className={field ? 'toolbar-chip-muted' : 'toolbar-chip-main'}>{modelLabel}</span>
      {tuning.effort && <span className="toolbar-chip-muted">{effortLabel}</span>}
      <CaretDownIcon size={12} aria-hidden="true"/>
    </button>
  </Dropdown>;
}
