import {useEffect, useState} from 'react';
import {Alert, Button, Empty, Form, Input, Modal, Popconfirm, Table, message} from 'antd';
import {MagnifyingGlassIcon, PlusIcon} from '@phosphor-icons/react';
import {useQueryClient} from '@tanstack/react-query';
import {deliveryKey, filenameError, saveDeliverable, useDeliverables, type Deliverable} from './deliverables';
import { loadPanel } from '../../shared/loadPanel';
import '../instruction/instructions.css';

const Editor = loadPanel(() => import('../../shared/MarkdownEditor').then(m => m.default));
const byteLength=(text:string)=>new TextEncoder().encode(text).length;

export function DeliverablePanel({onDirty}:{onDirty:(dirty:boolean)=>void}) {
  const library=useDeliverables();
  const cache=useQueryClient();
  const [query,setQuery]=useState('');
  const [original,setOriginal]=useState<Deliverable>();
  const [draft,setDraft]=useState<Deliverable>();
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  const [notice,holder]=message.useMessage();
  const [modal,dialogs]=Modal.useModal();
  const dirty=draft!==original;
  useEffect(()=>{onDirty(dirty);return ()=>onDirty(false);},[dirty,onDirty]);
  const active=(library.data ?? []).filter(i=>!i.archived);
  const search=query.trim().toLowerCase();
  const items=active.filter(i=>i.name.toLowerCase().includes(search) || i.filename.toLowerCase().includes(search));
  function open(item?:Deliverable) {setDraft(item);setOriginal(item);setError('');}
  async function close() {
    if (!busy && (!dirty || await modal.confirm({title:'放弃未保存的修改？',okText:'放弃修改',cancelText:'继续编辑'}))) open();
  }
  async function persist(item:Deliverable) {
    setBusy(true);setError('');
    try {
      const next=await saveDeliverable({...item,name:item.name.trim(),filename:item.filename.trim()});
      cache.setQueryData(deliveryKey,next);open();void notice.success(item.archived?'交付项已移除':'交付项已保存');
    } catch(e) {setError(e instanceof Error?e.message:String(e));void library.refetch();}
    finally {setBusy(false);}
  }
  const nameIssue=draft && (byteLength(draft.name.trim())>128 || /[\u0000-\u001f\u007f]/u.test(draft.name)) ? '名称须为 128 字节以内的单行文本' : '';
  const fileIssue=draft?.filename.trim() && filenameError(draft.filename.trim());
  const bodyIssue=draft && (byteLength(draft.description ?? '')>8000 || draft.description?.includes('\0')) ? '内容要求须为 8000 字节以内的有效文本' : '';
  return <section className="instruction-page" aria-label="交付内容管理">
    {holder}{dialogs}
    {library.isError && <Alert type="error" showIcon title={String(library.error)} action={<Button onClick={()=>void library.refetch()}>重试</Button>}/>}
    {error && !draft && <Alert type="error" showIcon title={error}/>}
    <header className="instruction-bar">
      <Input aria-label="搜索交付内容" placeholder="搜索名称或文件名" allowClear prefix={<MagnifyingGlassIcon/>} value={query} onChange={e=>setQuery(e.target.value)}/>
      <Button type="primary" icon={<PlusIcon/>} disabled={!library.data || busy}
        onClick={()=>open({id:crypto.randomUUID(),name:'',filename:'',description:'',revision:0,archived:false})}>新建交付项</Button>
    </header>
    <Table<Deliverable> dataSource={items} rowKey="id" pagination={false} loading={library.isPending} scroll={{x:440}}
      locale={{emptyText:<Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={search?'没有匹配的交付项':'暂无交付项'}/>}}
      columns={[
        {title:'交付项',dataIndex:'name',render:(name:string,item)=><Button type="link" size="small" disabled={busy} onClick={()=>open(item)}>{name}</Button>},
        {title:'文件名',dataIndex:'filename',render:(name:string)=><code>{name}</code>},
        {title:'内容要求',dataIndex:'description',ellipsis:true,render:(s:string)=>s || '—'},
        {title:'操作',width:72,align:'right',render:(_,item)=><Popconfirm title={'移除「'+item.name+'」？'} description="已引用它的流程仍可执行。"
          okText="移除" cancelText="取消" okButtonProps={{danger:true}} onConfirm={()=>persist({...item,archived:true})}>
          <Button type="text" danger size="small" disabled={busy}>移除</Button></Popconfirm>},
      ]}/>
    <Modal width={640} open={!!draft} destroyOnHidden title={draft?.revision?'编辑交付项':'新建交付项'} onCancel={close}
      okText="保存交付项" cancelText="取消" confirmLoading={busy} onOk={()=>draft && persist(draft)}
      okButtonProps={{disabled:!dirty || !draft?.name.trim() || !draft.filename.trim() || !!nameIssue || !!fileIssue || !!bodyIssue}}>
      {draft && <Form layout="vertical" disabled={busy}>
        {error && <Alert type="error" showIcon title={error}/>}
        <Form.Item label="名称" htmlFor="delivery-name" required help={nameIssue || undefined} validateStatus={nameIssue?'error':undefined}>
          <Input id="delivery-name" autoFocus maxLength={128} value={draft.name} onChange={e=>setDraft({...draft,name:e.target.value})}/></Form.Item>
        <Form.Item label="文件名" htmlFor="delivery-filename" required help={fileIssue || undefined} validateStatus={fileIssue?'error':undefined}>
          <Input id="delivery-filename" placeholder="checklist.md" value={draft.filename} onChange={e=>setDraft({...draft,filename:e.target.value})}/></Form.Item>
        <Form.Item className="delivery-description-field" label="内容要求" htmlFor="delivery-description" help={bodyIssue || undefined} validateStatus={bodyIssue?'error':undefined}>
          <Editor key={draft.id} inputId="delivery-description" label="内容要求" placeholder="这份文件需要包含什么？"
            value={draft.description ?? ''} disabled={busy} onChange={description=>setDraft(current=>
              current && description !== (current.description ?? '') ? {...current,description} : current)}/>
        </Form.Item>
      </Form>}
    </Modal>
  </section>;
}
