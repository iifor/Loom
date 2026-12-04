import { useEffect, useRef, useState } from 'react';
import { Alert, Button, Empty, Flex, Segmented, Spin, Typography } from 'antd';
import { GitDiffIcon, XIcon } from '@phosphor-icons/react';
import { invoke } from '@tauri-apps/api/core';
import { ReviewPatch } from './ReviewPatch';
import './tools.css';

interface FileChange {path:string; raw:number[]; additions:number|null; deletions:number|null}
interface Review {base:string; target:string; files:FileChange[]; inherited_base:boolean}
interface Patch {text:string; truncated:boolean}

export function DiffPanel({directory,workspace,step,close,append}:{directory:string; workspace:string; step:string; close:()=>void; append:(text:string)=>void}) {
  const closeButton = useRef<HTMLButtonElement>(null);
  useEffect(() => { closeButton.current?.focus(); }, []);
  const [scope,setScope]=useState<'working'|'staged'>('working');
  const [revision,refresh]=useState(0);
  const [review,setReview]=useState<Review>();
  const [selection,select]=useState(0);
  const [patch,setPatch]=useState<Patch>();
  const [error,setError]=useState('');

  useEffect(()=>{
    let active=true;
    setReview(undefined);
    setError('');
    select(0);
    invoke<Review>('review_files',{directory,workspace,scope}).then(data=>{
      if(active) setReview(data);
    }).catch(e=>{if(active) setError(typeof e==='string'?e:'无法读取文件列表');});
    return ()=>{active=false;};
  },[directory,workspace,scope,revision]);

  useEffect(()=>{
    let active=true;
    setPatch(undefined);
    const file=review?.files[selection];
    if(review && file) {
      setError('');
      invoke<Patch>('review_patch',{directory,workspace,base:review.base,target:review.target,raw:file.raw})
        .then(data=>{if(active)setPatch(data);})
        .catch(e=>{if(active)setError(typeof e==='string'?e:'无法读取文件差异');});
    }
    return ()=>{active=false;};
  },[directory,workspace,review,selection]);

  return <aside className="diff-inspector" aria-label="代码改动">
    <div className="inspector-heading"><GitDiffIcon/><strong>代码改动</strong><code>{step}</code>
      <button ref={closeButton} className="icon-button" aria-label="关闭改动" onClick={close}><XIcon/></button></div>
    <Flex vertical gap="middle">
      <Flex justify="space-between" align="center">
        <Segmented value={scope} options={[{label:'工作目录',value:'working'},{label:'暂存区',value:'staged'}]} onChange={setScope} />
        <Button onClick={()=>refresh(n=>n+1)}>刷新</Button>
      </Flex>
      {review && <Typography.Text type="secondary">
        对比{review.inherited_base?'工作区创建时':'步骤启动时'}的提交 {review.base.slice(0,8)}
      </Typography.Text>}
      {error && <Alert type="error" showIcon title={error}/>}
      {!error && !review && <Spin/>}
      {review?.files.length===0 && <Empty description="相对基线没有改动"/>}
      {!!review?.files.length && <>
        <div className="changed-files" aria-label="变更文件">{review.files.map((file,index) =>
          <button key={index} className="changed-file" aria-pressed={index === selection} onClick={() => select(index)}>
            <code>{file.path}</code>{file.additions === null ? <small>二进制</small> :
            <small><span className="added">+{file.additions}</span> <span className="removed">−{file.deletions}</span></small>}
          </button>)}</div>
        {patch ? <>
          {patch.truncated && <Alert type="info" title="此文件仅显示前 1 MiB 差异"/>}
          <ReviewPatch key={review.target+'/'+selection} patch={patch.text} path={review.files[selection].path} append={append}/>
        </> : !error && <Spin/>}
      </>}
    </Flex>
  </aside>;
}
