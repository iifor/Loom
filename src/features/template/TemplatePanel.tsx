import { useContext, useEffect, useState } from 'react';
import { Alert, Button, Form, Input, InputNumber, Popconfirm, Select, Space, Spin, Switch } from 'antd';
import { ArrowDownIcon, ArrowUpIcon, CheckIcon } from '@phosphor-icons/react';
import { useQueryClient } from '@tanstack/react-query';
import { invoke, isTauri } from '@tauri-apps/api/core';
import { TuningPicker } from '../agent/TuningPicker';
import {useDeliverables, type DeliveryFile} from '../deliverable/deliverables';
import { useInstructions, type InstructionSource } from '../instruction/instructions';
import { SettingsContext } from '../settings/useWorkbenchSettings';
import { WorkflowCanvas, type WorkflowLink } from './WorkflowCanvas';
import exampleYaml from '../../../templates/subscription.yaml?raw';
import './template.css';

interface StepOutput { artifact?: string; files?: DeliveryFile[]; topic?: string; verdict?: string; read_only?: boolean }
interface Step { requires_approval?:boolean; agent: string; model?: string | null; effort?: string | null; key: string; prompt: string; instructions?: InstructionSource[]; needs: string[]; output?: StepOutput; pending_failure?:string; on_return?: {target:string; max_returns:number; failure?:string} }
interface Process { name: string; prompt: string; instructions?: InstructionSource[]; output?: StepOutput; failure?: string }
export interface Template { version: number; name: string; steps: Step[]; subscription?: boolean }
// The flow new tasks run (the user's saved one or the built-in one), plus the built-in one for its ready-made processes.
export interface DefaultFlow { template: Template; custom: boolean; builtIn: Template }
export const defaultFlowKey = ['default-flow'];
const previewFlowKey = 'ifor-workbench.preview-flow';

function sources(step: Step): InstructionSource[] {
  return step.instructions ?? (step.prompt ? [{text:step.prompt}] : []);
}

function failureMarker(step: Step) {
  return step.on_return?.failure ?? step.pending_failure;
}

function returnSettings(step: Step, target: string | undefined, failure: string | undefined) {
  return target
    ? {on_return:{target, max_returns:step.on_return?.max_returns ?? 2, failure}, pending_failure:undefined}
    : {on_return:undefined, pending_failure:failure};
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

// Edits the default flow. Tasks are started from the new-task page or a workspace, never from here.
export function TemplatePanel({onDirty, onSaved}: {onDirty:(dirty:boolean)=>void; onSaved?:()=>void}) {
  const settings = useContext(SettingsContext);
  const queries = useQueryClient();
  const library = useInstructions();
  const deliveries = useDeliverables();
  const [template, setTemplate] = useState<Template>({version:1, name:'新流程', steps:[], subscription:true});
  // The flow as last loaded or saved, so edits can be undone.
  const [baseline, setBaseline] = useState<Template>();
  const [custom, setCustom] = useState(false);
  // The saved flow exists but no longer loads; only restoring the built-in one gets out of it.
  const [broken, setBroken] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [justSaved, setJustSaved] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(true);
  const [selected, select] = useState(0);
  const [draftKey,setDraftKey] = useState<string>();
  // Built-in processes are the steps of the bundled subscription template.
  const [bundled, setBundled] = useState<Template>();
  const [builtIn, setBuiltIn] = useState<Process[]>([]);
  const [saved, setSaved] = useState<Process[]>([]);
  const [nameDraft, setNameDraft] = useState<{index:number; value:string}>();
  const step = template.steps[selected];
  const changingKey = draftKey !== undefined && draftKey !== step?.key;
  const invalidKey = changingKey && (!draftKey.trim() || new TextEncoder().encode(draftKey).length > 128
    || template.steps.some((s,i) => i !== selected && s.key === draftKey));
  useEffect(() => {
    onDirty(dirty || changingKey);
    return () => onDirty(false);
  }, [dirty,changingKey,onDirty]);
  useEffect(() => {
    let active = true;
    const initial = isTauri() ? invoke<DefaultFlow>('load_default_flow') : import('yaml').then(({parse}) => {
      const example: Template = parse(exampleYaml);
      const template = {...example, steps:example.steps.map(s=>({...s,needs:s.needs ?? []}))};
      const saved = localStorage.getItem(previewFlowKey);
      return {template:saved ? JSON.parse(saved) as Template : template, custom:!!saved, builtIn:template};
    });
    initial.then(flow => {if (active) {open(flow.template); setCustom(flow.custom); setBundled(flow.builtIn);
      setBuiltIn(flow.builtIn.steps.map(s=>({name:s.key,prompt:s.prompt,instructions:s.instructions,output:s.output,failure:failureMarker(s)})));}})
      .catch(e => {if (active) {setError(String(e)); setBroken(true);}}).finally(() => {if (active) setBusy(false);});
    if (isTauri()) invoke<Process[]>('list_processes').then(p => {if (active) setSaved(p);}).catch(e => {if (active) setError(String(e));});
    return () => {active = false;};
  }, []);
  const catalog = new Map((library.data ?? []).map(i => [i.id, i]));
  function body(parts: InstructionSource[]) {
    return parts.map(part => typeof part === 'string' ? catalog.get(part)?.body ?? '' : part.text).join('\n\n');
  }
  const parts = step ? sources(step) : [];
  const inline = parts.find(part => typeof part !== 'string');
  const selectedIds = parts.map(part => typeof part === 'string' ? part : 'inline');
  const choices = [...catalog.values()].filter(i => !i.archived || selectedIds.includes(i.id))
    .map(i => ({value:i.id,label:i.name + (i.archived ? '（已移除）' : '')}));
  if (inline) choices.unshift({value:'inline',label:'原步骤指令'});
  function changeInstructions(ids: string[]) {
    const instructions = ids.map(id => id === 'inline' && inline ? inline : id);
    patch(selected, {instructions, prompt:body(instructions)});
  }
  const deliveryCatalog = deliveries.data ?? [];
  const legacyFilename = step?.output?.artifact || `step-${selected+1}.md`;
  const selectedFiles: DeliveryFile[] = step?.output?.files ?? [{filename:legacyFilename}];
  const fileKey = (file:DeliveryFile)=> file.id ?? 'original:'+file.filename;
  const fileChoices = deliveryCatalog.filter(item=>!item.archived || selectedFiles.some(f=>f.id===item.id))
    .map(item=>({value:item.id,label:item.name+' · '+item.filename+(item.archived?'（已移除）':'')}));
  for (const file of selectedFiles) {
    if (!fileChoices.some(c=>c.value===fileKey(file))) fileChoices.push({value:fileKey(file),label:file.filename+'（原交付文件）'});
  }
  function changeDeliveries(keys:string[]) {
    const files=keys.map(key=>{
      const item=deliveryCatalog.find(i=>i.id===key);
      if (item) return {id:item.id,filename:item.filename,description:item.description};
      return selectedFiles.find(file=>fileKey(file)===key)!;
    });
    // Choosing a library definition replaces a legacy filename for the same document.
    const named=new Set(files.filter(f=>f.id).map(f=>f.filename.toLowerCase()));
    const selection=files.filter(f=>f.id || !named.has(f.filename.toLowerCase()));
    patch(selected,{output:{...step.output,artifact:selection[0]?.filename ?? '',files:selection}});
  }
  const processes = [...builtIn, ...saved];
  const process = step && processes.find(p => (p.instructions ? body(p.instructions) : p.prompt) === body(parts)
    && (p.output?.files || step.output?.files
      ? JSON.stringify(p.output?.files?.map(fileKey)) === JSON.stringify(step.output?.files?.map(fileKey))
      : (p.output?.artifact || `step-${selected+1}.md`) === legacyFilename)
    && (p.output?.verdict ?? '') === (step.output?.verdict ?? '')
    && (p.failure ?? '') === (failureMarker(step) ?? '')
    && !!p.output?.read_only === !!step.output?.read_only);
  const processName = nameDraft?.index === selected ? nameDraft.value : step?.key ?? '';
  const overwrites = saved.some(p => p.name === processName.trim());
  function applyProcess(name: string) {
    const p = processes.find(p => p.name === name);
    if (!p) return;
    // A completion topic must be unique within a flow even when several steps reuse a process.
    const topicInUse = p.output?.topic && template.steps.some((s,i)=>i !== selected && s.output?.topic === p.output?.topic);
    const topic = topicInUse ? step.output?.topic : p.output?.topic;
    patch(selected,{prompt:p.prompt,instructions:p.instructions,output:{...p.output,topic},
      ...returnSettings(step, step.on_return?.target, p.failure)});
  }
  async function saveProcess() {
    try {
      setSaved(await invoke<Process[]>('save_process',{process:{name:processName.trim(),prompt:body(parts),
        output:{...step.output, artifact:step.output?.artifact || selectedFiles[0]?.filename},failure:failureMarker(step)}}));
      setNameDraft(undefined); setError('');
    } catch (e) {setError(String(e));}
  }
  async function deleteProcess(name: string) {
    try {setSaved(await invoke<Process[]>('delete_process',{name}));}
    catch (e) {setError(String(e));}
  }
  function edit(t: Template) {
    const steps = t.steps.map(s => s.on_return && !ancestors(t.steps,s).some(p => p.key === s.on_return?.target)
      ? {...s,...returnSettings(s, undefined, failureMarker(s))} : s);
    setTemplate({...t,steps}); setDirty(true); setJustSaved(false); setError('');
  }
  // Shows a flow as the clean state: freshly loaded, saved, undone or restored.
  function open(t: Template) {
    setTemplate(t); setBaseline(t); setDirty(false); setDraftKey(undefined); select(0);
  }
  async function save() {
    if (busy || !dirty || invalidKey || !template.steps.length) return;
    setBusy(true); setError('');
    try {
      const next = {...template, steps:template.steps.map(s => ({...s, prompt:body(sources(s))}))};
      for (const s of next.steps) {
        if (template.subscription && s.output?.files?.length===0) throw Error('请为「'+s.key+'」至少选择一项交付内容');
        if (!s.prompt.trim() || new TextEncoder().encode(s.prompt).length > 24000) {
          throw new Error('请为「'+s.key+'」选择指令，正文合计须在 24000 字节以内');
        }
      }
      if (isTauri()) await invoke('save_default_flow',{template:next});
      else localStorage.setItem(previewFlowKey, JSON.stringify(next));
      setTemplate(next); setBaseline(next); setDirty(false); setCustom(true); setJustSaved(true);
      await queries.invalidateQueries({queryKey:defaultFlowKey});
      onSaved?.();
    } catch (e) {setError(String(e));}
    finally {setBusy(false);}
  }
  async function restore() {
    setBusy(true); setError('');
    try {
      if (isTauri()) open(await invoke<Template>('reset_default_flow'));
      else if (bundled) { localStorage.removeItem(previewFlowKey); open(bundled); }
      setCustom(false); setBroken(false); setJustSaved(false);
      await queries.invalidateQueries({queryKey:defaultFlowKey});
    } catch (e) {setError(String(e));}
    finally {setBusy(false);}
  }
  function patch(i: number, patch: Partial<Step>) {
    edit({...template,steps:template.steps.map((s,index)=>index===i ? {...s,...patch} : s)});
  }
  function add(between?: WorkflowLink) {
    if (template.steps.length >= 256) return;
    let n = template.steps.length + 1;
    while (template.steps.some(s=>s.key==='step-'+n)) n++;
    const key = 'step-' + n;
    const index = between ? template.steps.findIndex(s=>s.key===between.to && s.needs.includes(between.from)) : template.steps.length;
    if (index < 0) return;
    const steps = template.steps.map((s,i)=>between && i===index ? {...s, needs:s.needs.map(k=>k===between.from ? key : k)} : s);
    steps.splice(index,0,{key,agent:settings?.value?.defaultWorker ?? 'codex',prompt:'',output:{files:[]},needs:between ? [between.from] : []});
    edit({...template,steps});
    setDraftKey(undefined); select(index);
  }
  function connectionIssue(from: string, to: string) {
    if (from === to) return '步骤不能依赖自身。';
    const source = template.steps.find(s=>s.key===from), target = template.steps.find(s=>s.key===to);
    if (!source || !target) return '找不到要连接的步骤。';
    if (target.needs.includes(from)) return '这条依赖已经存在。';
    if (ancestors(template.steps,source).some(s=>s.key===to)) return '这条连线会形成循环依赖。';
  }
  function connect(from: string, to: string) {
    if (busy || invalidKey || connectionIssue(from,to)) return;
    const index = template.steps.findIndex(s=>s.key===to);
    patch(index,{needs:[...template.steps[index].needs,from]});
    setDraftKey(undefined); select(index);
  }
  function returnIssue(from: string, to: string) {
    const source = template.steps.find(s=>s.key===from);
    if (!source) return '找不到要连接的步骤。';
    if (from === to) return '步骤不能打回到自身。';
    if (source.on_return?.target === to) return '这条打回已经存在。';
    if (!ancestors(template.steps,source).some(s=>s.key===to)) return '只能打回到它依赖的上游步骤。';
  }
  function setReturn(from: string, to: string) {
    if (busy || invalidKey || returnIssue(from,to)) return;
    const index = template.steps.findIndex(s=>s.key===from);
    const source = template.steps[index];
    patch(index, returnSettings(source, to, failureMarker(source)));
    setDraftKey(undefined); select(index);
  }
  function disconnect({from,to,kind}: WorkflowLink) {
    const index = template.steps.findIndex(s=>s.key===(kind==='return' ? from : to));
    if (busy || invalidKey || index < 0) return;
    patch(index,kind==='return' ? returnSettings(template.steps[index], undefined, failureMarker(template.steps[index])) : {needs:template.steps[index].needs.filter(k=>k!==from)});
    setDraftKey(undefined); select(index);
  }
  function commitKey() {
    if (!changingKey || invalidKey) return;
    const key = draftKey;
    const old = template.steps[selected].key;
    edit({...template,steps:template.steps.map((s,i)=>({...s,key:i===selected?key:s.key,
      needs:s.needs.map(k=>k===old?key:k),on_return:s.on_return?.target===old?{...s.on_return,target:key}:s.on_return}))});
    setDraftKey(undefined);
  }
  function move(d: number) {
    const steps=[...template.steps], next=selected+d;
    [steps[selected],steps[next]]=[steps[next],steps[selected]];
    edit({...template,steps}); select(next);
  }
  function remove() {
    const key=template.steps[selected].key;
    edit({...template,steps:template.steps.filter((_,i)=>i!==selected).map(s=>({...s,needs:s.needs.filter(k=>k!==key)}))});
    select(Math.max(0,selected-1));
  }

  return <section className="workflow-studio" aria-label="流程编排">
    {error && <Alert type="error" showIcon banner title={error}/>}
    {template.subscription && deliveries.isError && <Alert type="error" showIcon banner title={String(deliveries.error)} action={<Button onClick={()=>void deliveries.refetch()}>重试</Button>}/>}
    {library.isError && <Alert type="error" showIcon banner title="无法加载指令库" action={<Button onClick={()=>void library.refetch()}>重试</Button>}/>}
    {busy && !template.steps.length ? <Spin aria-label="正在加载流程"/> : <Form layout="vertical" disabled={busy} className="workflow-form">
      <header className="workflow-bar">
        <Input className="workflow-name" variant="borderless" aria-label="流程名称" placeholder="未命名流程" maxLength={128}
          value={template.name} onChange={e=>edit({...template,name:e.target.value})}/>
        <label className="inline-option">订阅交接 <Switch size="small" aria-label="订阅交接" checked={!!template.subscription} onChange={subscription=>edit({...template,subscription})}/></label>
      </header>
      <div className="template-grid">
        <WorkflowCanvas steps={template.steps} selected={selected} disabled={busy || !!invalidKey}
          onSelect={i=>{setDraftKey(undefined);select(i);}} edit={{onAdd:add,connectionIssue,onConnect:connect,returnIssue,onReturn:setReturn,onDisconnect:disconnect}}/>
        {step && <section className="step-inspector" aria-label="步骤设置">
          <div className="flow-section-title"><h2>步骤<small>{String(selected + 1).padStart(2, '0')}</small></h2>
            <Space size={4} wrap>
              <Button type="text" size="small" title="上移步骤" aria-label="上移步骤" icon={<ArrowUpIcon/>} disabled={busy || !!invalidKey || selected===0} onClick={()=>move(-1)}/>
              <Button type="text" size="small" title="下移步骤" aria-label="下移步骤" icon={<ArrowDownIcon/>} disabled={busy || !!invalidKey || selected===template.steps.length-1} onClick={()=>move(1)}/>
              <Popconfirm title="移除此步骤及其他步骤对它的依赖？" onConfirm={remove}><Button size="small" type="text" danger disabled={busy || !!invalidKey}>移除</Button></Popconfirm>
            </Space>
          </div>
          <div className="step-fields">
          <div className="step-identity">
            <Form.Item label="步骤标识" validateStatus={invalidKey?'error':undefined} help={invalidKey?'请输入唯一的步骤标识，最长 128 字节。':undefined}>
              <Input aria-label="步骤标识" value={draftKey ?? step.key} onChange={e=>setDraftKey(e.target.value === step.key ? undefined : e.target.value)}
                onBlur={commitKey} onPressEnter={e=>{e.preventDefault();e.currentTarget.blur();}} onKeyDown={e=>{if(e.key==='Escape')setDraftKey(undefined);}}/>
            </Form.Item>
            {/* One control for who runs the step and how. Other providers start from their CLI defaults,
                so choosing there replaces the Agent together with its model and effort. */}
            <Form.Item label="执行 Agent" htmlFor="step-agent">
              <TuningPicker field id="step-agent" agent={step.agent} disabled={busy}
                tuning={{model:step.model ?? undefined, effort:step.effort ?? undefined}}
                onChange={(agent, {model, effort})=>patch(selected,{agent, model, effort})}/>
            </Form.Item>
          </div>
          <Form.Item label="前置步骤"><Select mode="multiple" aria-label="前置步骤" placeholder="可独立执行" value={step.needs} onChange={needs=>patch(selected,{needs})}
            options={template.steps.filter((s,i)=>i!==selected && s.key).map(s=>({value:s.key,label:s.key,
              disabled:!step.needs.includes(s.key) && !!connectionIssue(s.key,step.key)}))}/></Form.Item>
          {step.needs.length > 0 && <div className="step-identity">
            <Form.Item label="打回到"><Select aria-label="打回到" allowClear placeholder="关闭打回" value={step.on_return?.target}
              options={ancestors(template.steps,step).map(s=>({value:s.key,label:s.key}))}
              onChange={target=>patch(selected, returnSettings(step, target, failureMarker(step)))}/></Form.Item>
            {step.on_return && <Form.Item label="最大打回次数"><InputNumber aria-label="最大打回次数" min={0} max={5} precision={0}
              value={step.on_return.max_returns} onChange={value=>{if(value!==null && step.on_return) patch(selected,{on_return:{...step.on_return,max_returns:value}});}}/></Form.Item>}
          </div>}
          <div className="step-options">
            <label className="inline-option"><Switch aria-label="执行前由我确认" checked={!!step.requires_approval} onChange={requires_approval=>patch(selected,{requires_approval})}/>执行前由我确认</label>
            {template.subscription && <label className="inline-option"><Switch aria-label="只读执行" checked={!!step.output?.read_only}
              onChange={read_only=>patch(selected,{output:{...step.output,read_only}})}/>只读执行</label>}
          </div>
          <Form.Item label="工序"><Space.Compact block>
            <Select aria-label="工序" placeholder="自定义" value={process?.name ?? null} onChange={applyProcess}
              options={[{label:'内置',options:builtIn.map(p=>({value:p.name,label:p.name}))},
                ...(saved.length ? [{label:'我的',options:saved.map(p=>({value:p.name,label:p.name}))}] : [])]}/>
            {process && saved.includes(process) && <Popconfirm title={`删除工序「${process.name}」？`} description="已选用它的步骤不受影响。"
              onConfirm={()=>deleteProcess(process.name)}><Button danger>删除</Button></Popconfirm>}
          </Space.Compact></Form.Item>
          <Form.Item label="步骤指令" htmlFor="step-instructions" required><Select id="step-instructions" aria-label="步骤指令" mode="multiple" showSearch={{optionFilterProp:'label'}}
            placeholder="选择指令" options={choices} value={selectedIds} onChange={changeInstructions}
            loading={library.isPending} disabled={busy || !library.data}/>
            {inline && <details><summary>查看原步骤指令</summary><div className="protocol-preview">{inline.text}</div></details>}</Form.Item>
          {template.subscription && <>
          <Form.Item label="交付内容" htmlFor="step-deliverables" required
            validateStatus={!selectedFiles.length?'error':undefined} help={!selectedFiles.length?'至少选择一项交付内容':undefined}>
            <Select id="step-deliverables" aria-label="交付内容" mode="multiple" showSearch={{optionFilterProp:'label'}}
              placeholder="选择交付项" options={fileChoices} value={selectedFiles.map(fileKey)} onChange={changeDeliveries}
              loading={deliveries.isPending} disabled={busy || !deliveries.data}/>
          </Form.Item>
          <Form.Item label="成功标记（回复最后一行）"><Input aria-label="成功标记" value={step.output?.verdict ?? ''} placeholder="STEP_DONE"
            onChange={e=>patch(selected,{output:{...step.output,verdict:e.target.value}})}/></Form.Item>
          <Form.Item label="失败标记" htmlFor="step-failure"><Input id="step-failure" placeholder="选填，配置打回目标后生效"
            value={failureMarker(step) ?? ''} onChange={e=>patch(selected, returnSettings(step, step.on_return?.target, e.target.value || undefined))}/></Form.Item>
          </>}
          {isTauri() && <Form.Item label="存为工序"><Space.Compact block>
            <Input aria-label="工序名称" placeholder="工序名称" maxLength={128} value={processName}
              onChange={e=>setNameDraft({index:selected,value:e.target.value})}/>
            <Popconfirm title="覆盖已保存的同名工序？" description="已选用它的步骤不受影响。" disabled={!overwrites} onConfirm={saveProcess}>
              <Button disabled={!processName.trim() || !body(parts).trim() || (template.subscription && !selectedFiles.length)} onClick={overwrites ? undefined : saveProcess}>保存</Button>
            </Popconfirm>
          </Space.Compact></Form.Item>}
          </div>
        </section>}
      </div>
      <footer className="save-bar workflow-save">
        <span className="save-status" role="status" data-saved={justSaved || undefined}>
          {justSaved && <CheckIcon size={14} aria-hidden="true"/>}{justSaved ? '已保存，新任务将按此流程执行' : dirty ? '有未保存的修改' : broken ? '' : custom ? '新任务按此流程执行' : '内置流程'}
        </span>
        {dirty && baseline && <Button type="text" disabled={busy} onClick={()=>open(baseline)}>撤销修改</Button>}
        {(custom || broken) && !dirty && <Popconfirm title="恢复内置流程？" description="已保存的流程将被删除，已开始的任务不受影响。" okText="恢复" cancelText="取消" onConfirm={restore}>
          <Button type="text" disabled={busy}>恢复内置流程</Button>
        </Popconfirm>}
        <Button type="primary" disabled={!dirty || !!invalidKey || !template.steps.length || !library.data} loading={busy && dirty} onClick={save}>保存流程</Button>
      </footer>
    </Form>}
  </section>;
}
