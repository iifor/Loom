import { lazy, Suspense, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { Alert, Button, Checkbox, Dropdown, Form, Input, InputNumber, Modal, Popconfirm, Select, Space, Spin, Tag, Tooltip, type InputRef } from 'antd';
import { ArrowCounterClockwiseIcon, ArrowDownIcon, ArrowUDownLeftIcon, ArrowUDownRightIcon, ArrowUpIcon, CaretDownIcon, CheckIcon, CodeIcon, DotsThreeIcon, FloppyDiskIcon, PlusIcon, TrashIcon } from '@phosphor-icons/react';
import { useQueryClient } from '@tanstack/react-query';
import { flowApi, ipcErrorMessage, isTauri } from '../../api';
import { TuningPicker } from '../agent/TuningPicker';
import { useInstructions, type InstructionSource } from '../instruction/instructions';
import { SettingsContext } from '../settings/useWorkbenchSettings';
import { WorkflowCanvas, type WorkflowLink } from './WorkflowCanvas';
import {
  dynamicFlowsKey,
  type SavedDynamicFlow,
  type Step,
  type Template,
  type V2FlowSpec,
  type V2StepKind,
} from './types';
import { fromV2Spec, toV2Yaml } from './v2Adapter';
import dynamicYaml from '../../../templates/dynamic_team.yaml?raw';
import './template.css';

const CodeEditor = lazy(() => import('../workspace/CodeEditor'));

export { defaultFlowKey, dynamicFlowsKey, type DefaultFlow, type SavedDynamicFlow, type Template } from './types';

const kindOptions: { value: V2StepKind; label: string }[] = [
  { value: 'agent', label: 'Agent 执行' },
  { value: 'human', label: '人工审批' },
  { value: 'command', label: '本地命令' },
  { value: 'expand', label: '子任务展开' },
];

function sources(step: Step): InstructionSource[] {
  return step.instructions ?? (step.prompt ? [{ text: step.prompt }] : []);
}

function failureMarker(step: Step) {
  return step.on_return?.failure ?? step.pending_failure;
}

function returnSettings(step: Step, target: string | undefined, failure: string | undefined) {
  return target
    ? {
        on_return: {
          target,
          max_returns: step.on_return?.max_returns ?? 2,
          failure,
          code_base: step.on_return?.code_base ?? 'keep',
        },
        pending_failure: undefined,
      }
    : { on_return: undefined, pending_failure: failure };
}

function ancestors(steps: Step[], step: Step) {
  const byKey = new Map(steps.map(s => [s.key, s]));
  const found = new Set<string>();
  const pending = [...step.needs];
  while (pending.length) {
    const key = pending.pop()!;
    if (key === step.key || found.has(key)) continue;
    found.add(key);
    const parent = byKey.get(key);
    if (parent) pending.push(...parent.needs);
  }
  return steps.filter(s => found.has(s.key));
}

// Visual v2 flow editor: directly reads and writes `flows/v2/*.yaml`.
export function TemplatePanel({ onDirty, onSaved, active = true }: { onDirty: (dirty: boolean) => void; onSaved?: () => void; active?: boolean }) {
  const settings = useContext(SettingsContext);
  const queries = useQueryClient();
  const library = useInstructions();
  const [modal, modalHolder] = Modal.useModal();

  const [flows, setFlows] = useState<SavedDynamicFlow[]>([]);
  const [flowId, setFlowId] = useState('dynamic_team');
  const [template, setTemplate] = useState<Template>({ version: 2, name: '新流程', steps: [] });
  const [baseline, setBaseline] = useState<Template>();
  const [dirty, setDirty] = useState(false);
  const [justSaved, setJustSaved] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(true);
  const [selected, select] = useState(0);
  type Snapshot = { template: Template; selected: number };
  const [past, setPast] = useState<Snapshot[]>([]);
  const [future, setFuture] = useState<Snapshot[]>([]);
  const [draftKey, setDraftKey] = useState<string>();
  const keyInput = useRef<InputRef>(null);
  const [saveAsOpen, setSaveAsOpen] = useState(false);
  const [newFlowId, setNewFlowId] = useState('');
  const [yamlOpen, setYamlOpen] = useState(false);
  const [yamlDraft, setYamlDraft] = useState('');
  const studio = useRef<HTMLElement>(null);
  const canvasReady = !busy || template.steps.length > 0;
  useEffect(() => {
    if (!active || !canvasReady) return;
    const canvas = studio.current?.querySelector<HTMLElement>('.graph-viewport');
    const focused = document.activeElement;
    if (!canvas?.getClientRects().length || studio.current?.contains(focused) ||
        focused?.closest('input, textarea, select, [contenteditable="true"]')) return;
    canvas.focus({preventScroll:true});
  }, [active, canvasReady]);

  const activeFlow = flows.find(f => f.id === flowId);
  const step = template.steps[selected];
  const stepKind: V2StepKind = step?.kind ?? 'agent';
  const showPrerequisites = selected > 0 || !!step?.needs.length;
  const changingKey = draftKey !== undefined && draftKey !== step?.key;
  const invalidKey =
    changingKey &&
    (!draftKey.trim() ||
      new TextEncoder().encode(draftKey).length > 128 ||
      template.steps.some((s, i) => i !== selected && s.key === draftKey));

  useEffect(() => {
    onDirty(dirty || changingKey);
    return () => onDirty(false);
  }, [dirty, changingKey, onDirty]);

  function openFlow(saved: SavedDynamicFlow) {
    setPast([]);
    setFuture([]);
    const mapped = fromV2Spec(saved.spec);
    setFlowId(saved.id);
    setTemplate(mapped);
    setBaseline(mapped);
    setDirty(false);
    setJustSaved(false);
    setDraftKey(undefined);
    setError('');
    select(0);
  }

  async function switchFlow(id: string) {
    if (id === flowId) return;
    const target = flows.find(f => f.id === id);
    if (!target) return;
    if (dirty || changingKey) {
      const confirmed = await modal.confirm({
        title: '放弃当前未保存修改？',
        content: `切换至「${target.spec.name}」后，当前画布上的未保存改动将会丢失。`,
        okText: '放弃并切换',
        cancelText: '继续编辑',
      });
      if (!confirmed) return;
    }
    openFlow(target);
  }

  useEffect(() => {
    let active = true;
    const loadAll = isTauri()
      ? flowApi.list()
      : import('yaml').then(({ parse }) => [
          { id: 'dynamic_team', builtIn: true, yaml: dynamicYaml, spec: parse(dynamicYaml) as V2FlowSpec },
        ]);
    loadAll
      .then(list => {
        if (!active) return;
        setFlows(list);
        const preferred = list.find(f => f.id === 'dynamic_team') ?? list[0];
        if (preferred) openFlow(preferred);
      })
      .catch(e => {
        if (active) setError(ipcErrorMessage(e, '无法加载 v2 流程列表'));
      })
      .finally(() => {
        if (active) setBusy(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const catalog = new Map((library.data ?? []).map(i => [i.id, i]));
  const body = useCallback(
    (parts: InstructionSource[]) =>
      parts.map(part => (typeof part === 'string' ? catalog.get(part)?.body ?? '' : part.text)).join('\n\n'),
    [library.data],
  );
  const parts = step ? sources(step) : [];
  const inline = parts.find(part => typeof part !== 'string');
  const selectedIds = parts.map(part => (typeof part === 'string' ? part : 'inline'));
  const choices = [...catalog.values()]
    .filter(i => !i.archived || selectedIds.includes(i.id))
    .map(i => ({ value: i.id, label: i.name + (i.archived ? '（已移除）' : '') }));
  if (inline) choices.unshift({ value: 'inline', label: '当前步骤正文' });

  function changeInstructions(ids: string[]) {
    const instructions = ids.map(id => (id === 'inline' && inline ? inline : id));
    patch(selected, { instructions, prompt: body(instructions) });
  }

  function edit(t: Template) {
    setPast(history => [...history.slice(-49), {template, selected}]);
    setFuture([]);
    const steps = t.steps.map(s =>
      s.on_return && !ancestors(t.steps, s).some(p => p.key === s.on_return?.target)
        ? { ...s, ...returnSettings(s, undefined, failureMarker(s)) }
        : s,
    );
    setTemplate({ ...t, steps });
    setDirty(true);
    setJustSaved(false);
    setError('');
  }

  function restoreSnapshot(snapshot: Snapshot) {
    setTemplate(snapshot.template);
    select(snapshot.selected);
    setDraftKey(undefined);
    setDirty(snapshot.template !== baseline);
    setJustSaved(false);
    setError('');
  }

  function undo() {
    if (busy || !past.length) return;
    setFuture(history => [...history, {template, selected}]);
    restoreSnapshot(past[past.length - 1]);
    setPast(past.slice(0, -1));
  }

  function redo() {
    if (busy || !future.length) return;
    setPast(history => [...history, {template, selected}]);
    restoreSnapshot(future[future.length - 1]);
    setFuture(future.slice(0, -1));
  }

  const prepareTemplate = useCallback((): Template => {
    const next: Template = {
      ...template,
      version: 2,
      steps: template.steps.map(s => ({
        ...s,
        prompt: (s.kind ?? 'agent') === 'agent' ? body(sources(s)) : s.prompt,
      })),
    };
    for (const s of next.steps) {
      const kind = s.kind ?? 'agent';
      if (kind === 'agent' && (!s.prompt.trim() || new TextEncoder().encode(s.prompt).length > 24000)) {
        throw new Error(`请为 Agent 步骤「${s.key}」填写步骤指令（24000 字节以内）`);
      }
      if (kind === 'command' && !(s.run ?? '').trim()) {
        throw new Error(`请为命令步骤「${s.key}」填写要执行的本地命令`);
      }
    }
    return next;
  }, [template, body]);

  const save = useCallback(
    async (targetId = flowId) => {
      if (busy || invalidKey || !template.steps.length) return;
      setBusy(true);
      setError('');
      try {
        const next = prepareTemplate();
        const yaml = toV2Yaml(next);
        if (isTauri()) {
          const saved = await flowApi.save(targetId, yaml);
          setFlows(prev => {
            const exists = prev.some(f => f.id === saved.id);
            return exists ? prev.map(f => (f.id === saved.id ? saved : f)) : [...prev, saved];
          });
          setFlowId(saved.id);
          const mapped = fromV2Spec(saved.spec);
          setTemplate(mapped);
          setBaseline(mapped);
        } else {
          setTemplate(next);
          setBaseline(next);
        }
        setPast([]);
        setFuture([]);
        setDirty(false);
        setJustSaved(true);
        await queries.invalidateQueries({ queryKey: dynamicFlowsKey });
        onSaved?.();
      } catch (e) {
        setError(ipcErrorMessage(e, '保存 v2 流程失败'));
      } finally {
        setBusy(false);
      }
    },
    [busy, invalidKey, template.steps.length, flowId, prepareTemplate, queries, onSaved],
  );

  function openYaml() {
    try {
      setYamlDraft(toV2Yaml(prepareTemplate()));
    } catch {
      setYamlDraft(activeFlow?.yaml ?? toV2Yaml(template));
    }
    setYamlOpen(true);
  }

  async function saveAs() {
    const id = newFlowId.trim();
    if (!id) return;
    setSaveAsOpen(false);
    setNewFlowId('');
    await save(id);
  }

  async function saveRawYaml() {
    if (busy || !yamlDraft.trim()) return;
    setBusy(true);
    setError('');
    try {
      if (isTauri()) {
        const saved = await flowApi.save(flowId, yamlDraft);
        setFlows(prev => prev.map(f => (f.id === saved.id ? saved : f)));
        openFlow(saved);
        setJustSaved(true);
        await queries.invalidateQueries({ queryKey: dynamicFlowsKey });
      }
      setYamlOpen(false);
    } catch (e) {
      setError(ipcErrorMessage(e, 'YAML 校验或保存失败'));
    } finally {
      setBusy(false);
    }
  }

  async function restoreBuiltIn() {
    if (!activeFlow?.builtIn) return;
    setBusy(true);
    setError('');
    try {
      if (isTauri()) {
        const restored = await flowApi.reset(flowId);
        setFlows(prev => prev.map(f => (f.id === restored.id ? restored : f)));
        openFlow(restored);
        await queries.invalidateQueries({ queryKey: dynamicFlowsKey });
      }
    } catch (e) {
      setError(ipcErrorMessage(e, '恢复内置流程失败'));
    } finally {
      setBusy(false);
    }
  }

  async function removeFlow() {
    if (!activeFlow || activeFlow.builtIn) return;
    setBusy(true);
    setError('');
    try {
      if (isTauri()) {
        await flowApi.delete(flowId);
        const nextList = flows.filter(f => f.id !== flowId);
        setFlows(nextList);
        if (nextList[0]) openFlow(nextList[0]);
        await queries.invalidateQueries({ queryKey: dynamicFlowsKey });
      }
    } catch (e) {
      setError(ipcErrorMessage(e, '删除流程失败'));
    } finally {
      setBusy(false);
    }
  }

  function patch(i: number, delta: Partial<Step>) {
    edit({ ...template, steps: template.steps.map((s, index) => (index === i ? { ...s, ...delta } : s)) });
  }

  function nextStepKey() {
    let n = template.steps.length + 1;
    while (template.steps.some(s => s.key === 'step-' + n)) n++;
    return 'step-' + n;
  }

  function duplicateSelected() {
    if (!step || template.steps.length >= 256) return;
    const steps = [...template.steps];
    steps.splice(selected + 1, 0, {...step, key: nextStepKey()});
    edit({...template, steps});
    setDraftKey(undefined);
    select(selected + 1);
  }

  function add(between?: WorkflowLink, after?: string) {
    if (template.steps.length >= 256) return;
    const key = nextStepKey();
    const index = between
      ? template.steps.findIndex(s => s.key === between.to && s.needs.includes(between.from))
      : template.steps.length;
    if (index < 0) return;
    const steps = template.steps.map((s, i) =>
      between && i === index ? { ...s, needs: s.needs.map(k => (k === between.from ? key : k)) } : s,
    );
    steps.splice(index, 0, {
      key,
      kind: 'agent',
      agent: settings?.value?.defaultWorker ?? 'codex',
      prompt: '',
      output: { verdict: 'DONE' },
      needs: between ? [between.from] : after ? [after] : [],
    });
    edit({ ...template, steps });
    setDraftKey(undefined);
    select(index);
  }

  function connectionIssue(from: string, to: string) {
    if (from === to) return '步骤不能依赖自身。';
    const source = template.steps.find(s => s.key === from);
    const target = template.steps.find(s => s.key === to);
    if (!source || !target) return '找不到要连接的步骤。';
    if (target.needs.includes(from)) return '这条依赖已经存在。';
    if (ancestors(template.steps, source).some(s => s.key === to)) return '这条连线会形成循环依赖。';
  }

  function connect(from: string, to: string) {
    if (busy || invalidKey || connectionIssue(from, to)) return;
    const index = template.steps.findIndex(s => s.key === to);
    patch(index, { needs: [...template.steps[index].needs, from] });
    setDraftKey(undefined);
    select(index);
  }

  function returnIssue(from: string, to: string) {
    const source = template.steps.find(s => s.key === from);
    if (!source) return '找不到要连接的步骤。';
    if (from === to) return '步骤不能打回到自身。';
    if (source.on_return?.target === to) return '这条打回已经存在。';
    if (!ancestors(template.steps, source).some(s => s.key === to)) return '只能打回到它依赖的上游步骤。';
  }

  function setReturn(from: string, to: string) {
    if (busy || invalidKey || returnIssue(from, to)) return;
    const index = template.steps.findIndex(s => s.key === from);
    const source = template.steps[index];
    patch(index, returnSettings(source, to, failureMarker(source)));
    setDraftKey(undefined);
    select(index);
  }

  function disconnect({ from, to, kind }: WorkflowLink) {
    const index = template.steps.findIndex(s => s.key === (kind === 'return' ? from : to));
    if (busy || invalidKey || index < 0) return;
    patch(
      index,
      kind === 'return'
        ? returnSettings(template.steps[index], undefined, failureMarker(template.steps[index]))
        : { needs: template.steps[index].needs.filter(k => k !== from) },
    );
    setDraftKey(undefined);
    select(index);
  }

  function commitKey() {
    if (!changingKey || invalidKey) return;
    const key = draftKey;
    const old = template.steps[selected].key;
    edit({
      ...template,
      steps: template.steps.map((s, i) => ({
        ...s,
        key: i === selected ? key : s.key,
        needs: s.needs.map(k => (k === old ? key : k)),
        on_return: s.on_return?.target === old ? { ...s.on_return, target: key } : s.on_return,
      })),
    });
    setDraftKey(undefined);
  }

  function move(d: number) {
    const steps = [...template.steps];
    const next = selected + d;
    if (!steps[selected] || !steps[next]) return;
    [steps[selected], steps[next]] = [steps[next], steps[selected]];
    edit({ ...template, steps });
    select(next);
  }

  function remove() {
    const key = template.steps[selected].key;
    edit({
      ...template,
      steps: template.steps
        .filter((_, i) => i !== selected)
        .map(s => ({ ...s, needs: s.needs.filter(k => k !== key) })),
    });
    select(Math.max(0, selected - 1));
  }

  const moreMenu = [
    ...(baseline && dirty ? [{
      key: 'discard', label: '放弃所有未保存修改', disabled: busy,
      onClick: () => {
        setPast(history => [...history.slice(-49), {template, selected}]);
        setFuture([]);
        restoreSnapshot({template: baseline, selected: 0});
      },
    }] : []),
    ...(isTauri()
      ? [
          {
            key: 'save-as',
            label: '另存为新流程…',
            icon: <PlusIcon size={14} />,
            disabled: busy || !!invalidKey || !template.steps.length,
            onClick: () => setSaveAsOpen(true),
          },
        ]
      : []),
    ...(isTauri() && activeFlow?.builtIn
      ? [
          {
            key: 'reset',
            label: '恢复内置默认',
            icon: <ArrowCounterClockwiseIcon size={14} />,
            disabled: busy,
            onClick: () => {
              void modal.confirm({
                title: '恢复为内置默认版本？',
                content: '将移除本地覆盖文件，已开始的任务不受影响。',
                okText: '恢复',
                cancelText: '取消',
                onOk: restoreBuiltIn,
              });
            },
          },
        ]
      : []),
    ...(isTauri() && activeFlow && !activeFlow.builtIn
      ? [
          {
            key: 'delete',
            label: '删除此流程',
            icon: <TrashIcon size={14} />,
            danger: true,
            disabled: busy,
            onClick: () => {
              void modal.confirm({
                title: `删除自定义流程「${template.name}」？`,
                content: '已开始的任务不受影响。',
                okText: '删除',
                cancelText: '取消',
                okButtonProps: { danger: true },
                onOk: removeFlow,
              });
            },
          },
        ]
      : []),
  ];

  return (
    <section ref={studio} className="workflow-studio" aria-label="流程编排" onKeyDown={event => {
      if (event.defaultPrevented || event.nativeEvent.isComposing || event.altKey ||
          !(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 's' ||
          !event.currentTarget.contains(event.target as Node) || yamlOpen || saveAsOpen) return;
      event.preventDefault();
      if (busy || invalidKey || event.repeat || !template.steps.length) return;
      if (event.shiftKey) {
        if (isTauri()) setSaveAsOpen(true);
      } else if (dirty) void save();
    }}>
      {modalHolder}
      {error && <Alert type="error" showIcon banner title={error} />}
      {library.isError && (
        <Alert
          type="error"
          showIcon
          banner
          title="无法加载指令库"
          action={<Button onClick={() => void library.refetch()}>重试</Button>}
        />
      )}
      {busy && !template.steps.length ? (
        <Spin aria-label="正在加载流程" />
      ) : (
        <Form layout="vertical" disabled={busy} className="workflow-form">
          <header className="workflow-bar">
            <div className="workflow-bar-identity">
              {flows.length > 1 && (
                <Dropdown
                  trigger={['click']}
                  disabled={busy}
                  menu={{
                    selectable: true,
                    selectedKeys: [flowId],
                    items: flows.map(f => ({
                      key: f.id,
                      label: `${f.spec.name}${f.builtIn ? ' · 内置' : ''}`,
                    })),
                    onClick: ({ key }) => void switchFlow(key),
                  }}
                >
                  <Tooltip title="切换流程">
                    <Button size="small" type="text" className="workflow-switch-btn" icon={<CaretDownIcon size={14} />} />
                  </Tooltip>
                </Dropdown>
              )}
              <Input
                className="workflow-name"
                variant="borderless"
                aria-label="流程名称"
                title={template.name}
                placeholder="未命名流程"
                maxLength={128}
                value={template.name}
                onChange={e => edit({ ...template, name: e.target.value })}
              />
              <Tag bordered={false} className="workflow-badge" title={flowId}>
                {activeFlow?.builtIn ? '内置' : '自定义'}
              </Tag>
            </div>
            <div className="workflow-bar-actions">
              <span className="workflow-status" role="status" data-saved={justSaved || undefined} data-dirty={dirty || undefined}>
                {justSaved && <CheckIcon size={13} aria-hidden="true" />}
                {justSaved ? '已保存' : dirty ? '未保存' : ''}
              </span>
              <Tooltip title="撤销（Ctrl / ⌘ + Z）">
                <Button size="small" type="text" aria-label="撤销" icon={<ArrowUDownLeftIcon size={16}/>} disabled={busy || !past.length} onClick={undo}/>
              </Tooltip>
              <Tooltip title="重做（Ctrl / ⌘ + Shift + Z）">
                <Button size="small" type="text" aria-label="重做" icon={<ArrowUDownRightIcon size={16}/>} disabled={busy || !future.length} onClick={redo}/>
              </Tooltip>
              <Button
                size="small"
                icon={<CodeIcon size={14} />}
                disabled={busy || !template.steps.length}
                onClick={openYaml}
              >
                YAML
              </Button>
              {moreMenu.length > 0 && (
                <Dropdown trigger={['click']} placement="bottomRight" menu={{ items: moreMenu }}>
                  <Button size="small" type="text" aria-label="更多流程操作" icon={<DotsThreeIcon size={18} weight="bold" />} />
                </Dropdown>
              )}
              <Tooltip title="保存流程（Ctrl / ⌘ + S）">
                <Button
                  size="small"
                  type="primary"
                  aria-label="保存流程"
                  icon={<FloppyDiskIcon size={16}/>}
                  disabled={!dirty || !!invalidKey || !template.steps.length}
                  loading={busy && dirty}
                  onClick={() => void save()}
                />
              </Tooltip>
            </div>
          </header>

          <div className="template-grid">
            <WorkflowCanvas
              key={flowId}
              steps={template.steps}
              selected={selected}
              disabled={busy || !!invalidKey}
              onSelect={i => {
                setDraftKey(undefined);
                select(i);
              }}
              edit={{
                onAdd: add,
                onUndo: undo,
                onRedo: redo,
                connectionIssue,
                onConnect: connect,
                returnIssue,
                onReturn: setReturn,
                onDisconnect: disconnect,
                onRemoveSelected: remove,
                onDuplicateSelected: duplicateSelected,
                onMoveSelected: move,
                onRename: () => keyInput.current?.focus({cursor:'all'}),
                onOpenYaml: openYaml,
              }}
            />
            {step && (
              <section className="step-inspector" aria-label="步骤设置">
                <div className="flow-section-title">
                  <h2>
                    步骤<small>{String(selected + 1).padStart(2, '0')}</small>
                  </h2>
                  <Space size={4} wrap>
                    <Button
                      type="text"
                      size="small"
                      title="上移步骤"
                      aria-label="上移步骤"
                      icon={<ArrowUpIcon />}
                      disabled={busy || !!invalidKey || selected === 0}
                      onClick={() => move(-1)}
                    />
                    <Button
                      type="text"
                      size="small"
                      title="下移步骤"
                      aria-label="下移步骤"
                      icon={<ArrowDownIcon />}
                      disabled={busy || !!invalidKey || selected === template.steps.length - 1}
                      onClick={() => move(1)}
                    />
                    <Popconfirm title="移除此步骤及其他步骤对它的依赖？" onConfirm={remove}>
                      <Button size="small" type="text" danger disabled={busy || !!invalidKey}>
                        移除
                      </Button>
                    </Popconfirm>
                  </Space>
                </div>

                <div className="step-fields">
                  <div className="step-group">
                    <div className="step-identity">
                      <Form.Item
                        label="步骤标识"
                        validateStatus={invalidKey ? 'error' : undefined}
                        help={invalidKey ? '请输入唯一的步骤标识，最长 128 字节。' : undefined}
                      >
                        <Input
                          ref={keyInput}
                          aria-label="步骤标识"
                          value={draftKey ?? step.key}
                          onChange={e => setDraftKey(e.target.value === step.key ? undefined : e.target.value)}
                          onBlur={commitKey}
                          onPressEnter={e => {
                            e.preventDefault();
                            if (!invalidKey) e.currentTarget.closest('.workflow-studio')?.querySelector<HTMLElement>('.graph-viewport')?.focus();
                          }}
                          onKeyDown={e => {
                            if (e.key !== 'Escape') return;
                            const canvas = e.currentTarget.closest('.workflow-studio')?.querySelector<HTMLElement>('.graph-viewport');
                            setDraftKey(undefined);
                            requestAnimationFrame(() => canvas?.focus({preventScroll:true}));
                          }}
                        />
                      </Form.Item>
                      <Form.Item label="节点类型">
                        <Select
                          aria-label="节点类型"
                          value={stepKind}
                          disabled={busy || stepKind === 'expand'}
                          options={kindOptions.map(o => ({ ...o, disabled: o.value === 'expand' }))}
                          onChange={kind =>
                            patch(selected, {
                              kind,
                              agent: kind === 'agent' ? settings?.value?.defaultWorker ?? 'codex' : kind,
                            })
                          }
                        />
                      </Form.Item>
                    </div>

                    {stepKind === 'agent' && (
                      <Form.Item label="执行 Agent" htmlFor="step-agent">
                        <TuningPicker
                          field
                          id="step-agent"
                          agent={step.agent}
                          disabled={busy}
                          tuning={{ model: step.model ?? undefined, effort: step.effort ?? undefined }}
                          onChange={(agent, { model, effort }) => patch(selected, { agent, model, effort })}
                        />
                      </Form.Item>
                    )}

                    {stepKind === 'command' && (
                      <Form.Item label="执行命令" required>
                        <Input.TextArea
                          aria-label="执行命令"
                          rows={3}
                          placeholder="例如：pnpm test"
                          value={step.run ?? ''}
                          onChange={e => patch(selected, { run: e.target.value })}
                        />
                      </Form.Item>
                    )}

                    {stepKind === 'expand' && (
                      <Alert
                        type="info"
                        showIcon
                        title={`动态子流展开（${step.v2Extra?.mode === 'dag' ? '并行 DAG' : '串行逐项'}）`}
                        description={
                          step.v2Extra?.subflow?.length
                            ? `子步骤：${step.v2Extra.subflow.map(s => s.key).join(' → ')}（可在顶部「YAML」中调整子流）`
                            : undefined
                        }
                      />
                    )}
                  </div>

                  {(showPrerequisites || stepKind !== 'human') && <div className="step-group">
                    <div className="step-group-title">流转与控制</div>
                    {showPrerequisites && <Form.Item label="前置步骤">
                      <Select
                        mode="multiple"
                        aria-label="前置步骤"
                        placeholder="无前置依赖（首步可执行）"
                        value={step.needs}
                        onChange={needs => patch(selected, { needs })}
                        options={template.steps
                          .filter((s, i) => i !== selected && s.key)
                          .map(s => ({
                            value: s.key,
                            label: s.key,
                            disabled: !step.needs.includes(s.key) && !!connectionIssue(s.key, step.key),
                          }))}
                      />
                    </Form.Item>}

                    {step.needs.length > 0 && stepKind !== 'expand' && (
                      <div className="step-identity">
                        <Form.Item label="打回到">
                          <Select
                            aria-label="打回到"
                            allowClear
                            placeholder="不打回"
                            value={step.on_return?.target}
                            options={ancestors(template.steps, step).map(s => ({ value: s.key, label: s.key }))}
                            onChange={target => patch(selected, returnSettings(step, target, failureMarker(step)))}
                          />
                        </Form.Item>
                        {step.on_return && (
                          <Form.Item label="最大打回次数">
                            <InputNumber
                              aria-label="最大打回次数"
                              min={1}
                              max={5}
                              precision={0}
                              style={{ width: '100%' }}
                              value={step.on_return.max_returns}
                              onChange={value => {
                                if (value !== null && step.on_return) {
                                  patch(selected, { on_return: { ...step.on_return, max_returns: value } });
                                }
                              }}
                            />
                          </Form.Item>
                        )}
                      </div>
                    )}

                    {stepKind !== 'human' && (
                      <div className="step-options">
                        <Checkbox
                          checked={!!step.requires_approval}
                          onChange={event => patch(selected, { requires_approval: event.target.checked })}
                        >
                          执行前由我确认
                        </Checkbox>
                        {stepKind === 'agent' && (
                          <Checkbox
                            checked={!!step.output?.read_only}
                            onChange={event => patch(selected, { output: { ...step.output, read_only: event.target.checked } })}
                          >
                            只读执行
                          </Checkbox>
                        )}
                      </div>
                    )}
                  </div>}

                  {stepKind === 'agent' && (
                    <div className="step-group">
                      <div className="step-group-title">执行指令</div>
                      <Form.Item label="复用指令库" htmlFor="step-instructions">
                        <Select
                          id="step-instructions"
                          aria-label="步骤指令"
                          mode="multiple"
                          showSearch={{ optionFilterProp: 'label' }}
                          placeholder="选择指令库或直接编辑下方正文"
                          options={choices}
                          value={selectedIds}
                          onChange={changeInstructions}
                          loading={library.isPending}
                          disabled={busy || !library.data}
                        />
                      </Form.Item>
                      <Form.Item label="指令正文" required>
                        <Input.TextArea
                          aria-label="指令正文"
                          autoSize={{ minRows: 4, maxRows: 10 }}
                          value={body(parts)}
                          onChange={e => patch(selected, { instructions: [{ text: e.target.value }], prompt: e.target.value })}
                        />
                      </Form.Item>
                    </div>
                  )}

                  {stepKind === 'human' && (
                    <div className="step-group">
                      <div className="step-group-title">人工审批提示</div>
                      <Form.Item>
                        <Input.TextArea
                          aria-label="人工审批提示"
                          autoSize={{ minRows: 3, maxRows: 8 }}
                          placeholder="告诉人工需要审查什么内容…"
                          value={step.prompt}
                          onChange={e => patch(selected, { prompt: e.target.value })}
                        />
                      </Form.Item>
                    </div>
                  )}

                  {stepKind !== 'expand' && (
                    <details className="step-advanced">
                      <summary>高级路由标识</summary>
                      <div className="step-identity">
                        <Form.Item label="通过路由">
                          <Input
                            aria-label="通过路由标识"
                            value={step.output?.verdict ?? ''}
                            placeholder={stepKind === 'human' ? 'APPROVE' : 'DONE'}
                            onChange={e => patch(selected, { output: { ...step.output, verdict: e.target.value } })}
                          />
                        </Form.Item>
                        <Form.Item label="打回路由">
                          <Input
                            aria-label="打回路由标识"
                            placeholder={stepKind === 'human' ? 'REWORK' : 'RETURN'}
                            value={failureMarker(step) ?? ''}
                            onChange={e =>
                              patch(selected, returnSettings(step, step.on_return?.target, e.target.value || undefined))
                            }
                          />
                        </Form.Item>
                      </div>
                    </details>
                  )}
                </div>
              </section>
            )}
          </div>
        </Form>
      )}

      <Modal
        open={saveAsOpen}
        title="另存为新 v2 流程"
        okText="保存"
        cancelText="取消"
        okButtonProps={{ disabled: !/^[a-zA-Z0-9_-]{1,64}$/.test(newFlowId.trim()) }}
        onOk={() => void saveAs()}
        onCancel={() => {
          setSaveAsOpen(false);
          setNewFlowId('');
        }}
      >
        <Form layout="vertical">
          <Form.Item
            label="流程标识（文件名）"
            help="仅支持字母、数字、短横线和下划线，例如 my_release_flow"
          >
            <Input
              value={newFlowId}
              placeholder="my_custom_flow"
              maxLength={64}
              onChange={e => setNewFlowId(e.target.value)}
            />
          </Form.Item>
        </Form>
      </Modal>
      <Modal
        open={yamlOpen}
        title={`v2 流程 YAML 源码（${flowId}.yaml）`}
        centered
        destroyOnHidden
        width="min(1280px, 94vw)"
        styles={{body: {display: 'flex', height: 'min(74dvh, calc(100dvh - 160px))'}}}
        okText={isTauri() ? '校验并保存' : '关闭'}
        cancelText="取消"
        confirmLoading={busy}
        onOk={() => (isTauri() ? void saveRawYaml() : setYamlOpen(false))}
        onCancel={() => setYamlOpen(false)}
      >
        {yamlOpen && <Suspense fallback={<Spin/>}>
          <CodeEditor
            doc={{path: `${flowId}.yaml`, original: yamlDraft, text: yamlDraft, version: 0}}
            change={setYamlDraft}
            ariaLabel="v2 流程 YAML 源码"
            wrap
          />
        </Suspense>}
      </Modal>
    </section>
  );
}
