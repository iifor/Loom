import { useEffect, useState } from 'react';
import { Alert, Button, Empty, Input, Modal, Popconfirm, Space, Table, message } from 'antd';
import { ArrowLeftIcon, CheckIcon, MagnifyingGlassIcon, PlusIcon } from '@phosphor-icons/react';
import { useQueryClient } from '@tanstack/react-query';
import { loadPanel } from '../../shared/loadPanel';
import { instructionKey, saveInstruction, useInstructions, type Instruction } from './instructions';
import './instructions.css';

const Editor = loadPanel(() => import('../../shared/MarkdownEditor').then(m => m.default));
const bytes = (value: string) => new TextEncoder().encode(value).length;

export function InstructionPanel({onDirty}: {onDirty:(value:boolean)=>void}) {
  const library = useInstructions();
  const queries = useQueryClient();
  const [modal, modalHolder] = Modal.useModal();
  const [notice, noticeHolder] = message.useMessage();
  const [query, setQuery] = useState('');
  const [draft, setDraft] = useState<Instruction>();
  const [original, setOriginal] = useState<Instruction>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const dirty = draft?.name !== original?.name || draft?.body !== original?.body;
  useEffect(() => {
    onDirty(dirty);
    return () => onDirty(false);
  }, [dirty, onDirty]);

  function edit(item: Instruction) {
    setOriginal(item); setDraft(item); setError('');
  }
  function close() {
    setDraft(undefined); setOriginal(undefined); setError('');
  }
  async function back() {
    if (!dirty || await modal.confirm({title:'放弃未保存的修改？', okText:'放弃修改', cancelText:'继续编辑'})) close();
  }
  async function persist(item: Instruction) {
    setBusy(true); setError('');
    try {
      const updated = await saveInstruction({...item, name:item.name.trim()});
      queries.setQueryData(instructionKey, updated);
      close();
      void notice.success(item.archived ? '指令已移除' : '指令已保存');
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      void library.refetch();
    } finally { setBusy(false); }
  }

  const active = (library.data ?? []).filter(i => !i.archived);
  const filtered = active.filter(i => i.name.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));
  const invalidName = draft && (bytes(draft.name.trim()) > 128 || /[\u0000-\u001f\u007f]/.test(draft.name)
    ? '名称须为 128 字节以内的单行文本' : active.some(i => i.id !== draft.id && i.name === draft.name.trim()) ? '指令名称已存在' : '');
  const invalidBody = draft && (bytes(draft.body) > 24000 || draft.body.includes('\0')) ? '正文须为 24000 字节以内的有效文本' : '';
  return <section className={draft ? "instruction-sheet" : "instruction-page"} aria-label={draft ? '指令编辑' : '指令列表'}>
    {modalHolder}{noticeHolder}
    {library.isError && <Alert type="error" showIcon title="无法加载指令库" action={<Button onClick={()=>void library.refetch()}>重试</Button>}/>}
    {error && <Alert type="error" showIcon title={error}/>}
    {draft ? <>
      <header className="instruction-navigation">
        <Button type="text" icon={<ArrowLeftIcon/>} onClick={back} disabled={busy}>指令列表</Button>
          <h1><Input className="instruction-title" aria-label="指令名称" aria-required="true" aria-invalid={!!invalidName}
            aria-describedby={invalidName ? 'instruction-name-error' : undefined} variant="borderless"
            autoFocus={!draft.revision} value={draft.name} maxLength={128} placeholder="输入指令名称" disabled={busy}
            onChange={e=>setDraft({...draft, name:e.target.value})}/></h1>
        {original?.revision && !dirty ? <span className="instruction-saved" role="status"><CheckIcon/>已保存</span> :
          <Button type="primary" loading={busy} disabled={!dirty || !draft.name.trim() || !draft.body.trim() || !!invalidName || !!invalidBody}
            onClick={()=>void persist(draft)}>保存指令</Button>}
      </header>
      {invalidName && <div className="instruction-validation" id="instruction-name-error" role="alert">{invalidName}</div>}
      <Editor key={draft.id} label="指令 Markdown 正文" placeholder="输入 Markdown 正文…" value={draft.body} disabled={busy} onChange={body=>setDraft(d=>d && {...d,body})}/>
        {invalidBody && <div className="instruction-validation" role="alert">{invalidBody}</div>}
    </> : <>
      <header className="instruction-bar">
        <Input placeholder="搜索指令名称" aria-label="搜索指令名称" prefix={<MagnifyingGlassIcon/>} allowClear value={query} onChange={e=>setQuery(e.target.value)}/>
        <Button type="primary" icon={<PlusIcon/>} disabled={!library.data || busy}
          onClick={()=>edit({id:crypto.randomUUID(), name:'', body:'', revision:0, archived:false})}>新建指令</Button>
      </header>
      <Table<Instruction> rowKey="id" loading={library.isPending} pagination={false} dataSource={filtered} scroll={{x:420}}
        locale={{emptyText:<Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={query ? '没有匹配的指令' : '暂无指令'}/>}}
        columns={[
          {title:'指令名称', dataIndex:'name', render:(name:string,item)=><Button type="link" size="small" onClick={()=>edit(item)} disabled={busy}>{name}</Button>},
          {title:'正文摘要', dataIndex:'body', ellipsis:true, render:(body:string)=>body.replace(/\s+/g,' ').trim()},
          {title:'操作', width:80, align:'right', render:(_,item)=><Space><Popconfirm title={'移除「'+item.name+'」？'}
            description="已选用它的流程仍可执行。" okText="移除" cancelText="取消" okButtonProps={{danger:true}} onConfirm={()=>persist({...item,archived:true})}>
            <Button type="text" danger size="small" disabled={busy}>移除</Button>
          </Popconfirm></Space>},
        ]}/>
    </>}
  </section>;
}
