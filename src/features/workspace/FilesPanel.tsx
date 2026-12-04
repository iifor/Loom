import { useEffect, useRef, useState } from 'react';
import { Alert, Button, Empty, Flex, Input, Modal, Popconfirm, Tooltip, Tree, type TreeDataNode } from 'antd';
import { ArrowClockwiseIcon, FileIcon, FilePlusIcon, FloppyDiskIcon, FolderIcon, FolderOpenIcon, FolderPlusIcon, PencilSimpleIcon, TrashIcon } from '@phosphor-icons/react';
import { useQueries, useQueryClient } from '@tanstack/react-query';
import { invoke } from '@tauri-apps/api/core';
import './tools.css';
interface Entry {name:string; directory:boolean}
export interface FileDocument {path:string; original:string; text:string; version:number}
const collate = new Intl.Collator(undefined,{numeric:true,sensitivity:'base'});
const sorted=(entries:Entry[])=>entries.sort((a,b)=>Number(b.directory)-Number(a.directory)||collate.compare(a.name,b.name));
const parent=(path:string)=>path.split('/').slice(0,-1).join('/');
const child=(dir:string,name:string)=>[dir,name].filter(Boolean).join('/');
const inside=(path:string,dir:string)=>path===dir || path.startsWith(dir+'/');

export default function FilesPanel({directory,workspace,onDirty,visible = true}: {directory:string;workspace?:string;visible?:boolean;onDirty:(dirty:boolean)=>void}){
  const [modal,holder]=Modal.useModal();
  const client=useQueryClient();
  const [expanded,setExpanded]=useState<string[]>([]);
  const [doc,setDoc]=useState<FileDocument>();
  const [Editor,setEditor] = useState<typeof import('./CodeEditor').default>();
  const [selected,setSelected]=useState<{path:string;directory:boolean}>();
  const [prompt,setPrompt]=useState<'file'|'folder'|'move'>();
  const [name,setName]=useState('');
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const serial=useRef(0);
  const version=useRef(0);
  const dirty=!!doc && doc.text!==doc.original;
  useEffect(()=>{onDirty(dirty);return ()=>onDirty(false);},[dirty,onDirty]);
  // The root and every expanded folder stay fresh while the panel is visible; agents edit files behind our back.
  const scope=['files',directory,workspace ?? ''];
  const listing=(folder:string)=>({queryKey:[...scope,folder],
    queryFn:()=>invoke<Entry[]>('list_files',{directory,workspace,path:folder}).then(sorted)});
  const folders=['',...expanded];
  const lists=useQueries({queries:folders.map(folder=>({...listing(folder),enabled:visible,refetchInterval:visible ? 2500 : false}))});
  const listError=lists[0].error;
  // Reading `data` from the results is what subscribes this panel to new listings.
  const loaded=new Map(folders.map((folder,i)=>[folder,lists[i].data]));
  const entries=(folder:string)=>loaded.get(folder) ?? client.getQueryData<Entry[]>([...scope,folder]);
  function nodes(folder:string):TreeDataNode[] {
    return (entries(folder) ?? []).map(entry=>{
      const key=child(folder,entry.name);
      return entry.directory
        ? {key,title:entry.name,icon:({expanded:open})=>open ? <FolderOpenIcon/> : <FolderIcon/>,
          children:entries(key) ? nodes(key) : undefined}
        : {key,title:entry.name,icon:<FileIcon/>,isLeaf:true};
    });
  }
  const target=selected ? (selected.directory ? selected.path : parent(selected.path)) : '';
  async function prepareEditor() {
    if (Editor) return;
    const module = await import('./CodeEditor');
    setEditor(() => module.default);
  }
  async function allowReplace(){return !dirty || await modal.confirm({title:'放弃未保存的文件修改？',okText:'放弃修改',cancelText:'继续编辑'});}
  async function loadFile(path:string){
    if(!await allowReplace())return;
    const seq=++serial.current;setError('');setBusy(true);
    try{
      const [text] = await Promise.all([invoke<string>('read_file',{directory,workspace,path}), prepareEditor()]);
      if(serial.current===seq){setDoc({path,original:text,text,version:++version.current});setSelected({path,directory:false});}
    }catch(e){if(serial.current===seq)setError(String(e));}finally{if(serial.current===seq)setBusy(false);}
  }
  async function saveFile(){
    if(!doc || busy || !dirty)return;
    const {path,text,original}=doc;setBusy(true);setError('');
    try{await invoke('save_file',{directory,workspace,path,content:text,expected:original});setDoc(d=>d?.path===path?{...d,original:text}:d);}
    catch(e){setError(String(e));}finally{setBusy(false);}
  }
  async function act(type:'file'|'folder'|'move'|'remove'){
    if(busy)return;
    const path=type==='move'||type==='remove'?selected?.path ?? '':child(target,name);
    if(!path.trim() || ((type==='move'||type==='remove') && dirty && inside(doc.path,path) && !await allowReplace()))return;
    setBusy(true);setError('');
    try{
      if(type==='file'){
        if(!await allowReplace())return;
        await prepareEditor();
        await invoke('save_file',{directory,workspace,path,content:'',expected:null});
        setDoc({path,text:'',original:'',version:++version.current});setSelected({path,directory:false});
      }else{
        await invoke('change_file',{directory,workspace,path,action:type==='move'?{kind:'move',destination:name}:{kind:type==='folder'?'create_directory':'remove'}});
        if(type!=='folder'){
          if(doc && inside(doc.path,path))setDoc(undefined);
          setExpanded(keys=>keys.filter(key=>!inside(key,path)));
          setSelected(undefined);
        }
      }
      setPrompt(undefined);
      await client.invalidateQueries({queryKey:scope});
    }catch(e){setError(String(e));}finally{setBusy(false);}
  }
  return <section className="file-tool" onKeyDownCapture={e=>{if ((e.ctrlKey||e.metaKey) && e.key.toLowerCase()==='s'){e.preventDefault();void saveFile();}}}>
    {holder}<div className="tool-toolbar"><code className="file-location">{target || '/'}</code>
      <div className="tool-actions">
        <Tooltip title="新建文件"><Button type="text" aria-label="新建文件" disabled={busy} icon={<FilePlusIcon/>} onClick={()=>{setName('');setPrompt('file');}}/></Tooltip>
        <Tooltip title="新建目录"><Button type="text" aria-label="新建目录" disabled={busy} icon={<FolderPlusIcon/>} onClick={()=>{setName('');setPrompt('folder');}}/></Tooltip>
        <Tooltip title="移动或重命名"><Button type="text" aria-label="移动或重命名" disabled={busy||!selected} icon={<PencilSimpleIcon/>}
          onClick={()=>{if(selected){setName(selected.path);setPrompt('move');}}}/></Tooltip>
        <Popconfirm title={'移除 '+(selected?.path ?? '')+'？'} disabled={busy||!selected} onConfirm={()=>act('remove')}>
          <Tooltip title="移除"><Button type="text" danger aria-label="移除" disabled={busy||!selected} icon={<TrashIcon/>}/></Tooltip>
        </Popconfirm>
      </div></div>
    {(error || listError) && <Alert type="warning" title={error || String(listError)} closable onClose={()=>setError('')}/>}
    <div className="file-layout"><aside aria-label="目录内容">
      <Tree.DirectoryTree blockNode treeData={nodes('')} expandedKeys={expanded} onExpand={keys=>setExpanded(keys.map(String))}
        loadData={node=>client.fetchQuery(listing(String(node.key))).then(()=>{},e=>setError(String(e)))}
        selectedKeys={selected ? [selected.path] : []}
        onRightClick={({node})=>setSelected({path:String(node.key),directory:!node.isLeaf})}
        onSelect={(_,{node})=>{const path=String(node.key);if(node.isLeaf)void loadFile(path);else setSelected({path,directory:true});}}/>
    </aside><div className="file-document">
      {doc && <div className="file-heading"><code>{doc.path}</code>
        {dirty && <span className="unsaved-dot" role="img" aria-label="未保存" title="未保存"/>}
        <div className="tool-actions">
          <Tooltip title="保存（⌘S）"><Button type="text" aria-label="保存" disabled={busy||!dirty} icon={<FloppyDiskIcon/>} onClick={saveFile}/></Tooltip>
          <Tooltip title="重新载入"><Button type="text" aria-label="重新载入" disabled={busy} icon={<ArrowClockwiseIcon/>} onClick={()=>loadFile(doc.path)}/></Tooltip>
        </div></div>}
      {doc && Editor ? <Editor doc={doc} change={text=>setDoc(d=>d && ({...d,text}))}/>
        : <Empty className="file-empty" image={Empty.PRESENTED_IMAGE_SIMPLE} description={busy ? '正在打开…' : '从左侧选择文件'}/>}
    </div></div>
    <Modal open={!!prompt} title={prompt==='move'?'目标路径（相对工作区）':prompt==='folder'?'新目录名称':'新文件名称'} onCancel={()=>setPrompt(undefined)}
      onOk={()=>prompt && act(prompt)} okButtonProps={{disabled:!name.trim()}} confirmLoading={busy}>
      <Flex vertical gap="small"><Input aria-label="文件路径" value={name} onChange={e=>setName(e.target.value)}/>{error && <Alert title={error} type="error"/>}</Flex>
    </Modal>
  </section>;
}
