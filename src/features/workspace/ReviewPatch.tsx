import { useMemo, useState } from 'react';
import { Button, Flex, Input } from 'antd';
import './tools.css';

interface PatchLine { text: string; number?: number; side?: 'old' | 'new' }

// Unified-diff coordinates advance separately for removed and added lines.
function readLines(patch: string): PatchLine[] {
  let oldLine = 0, newLine = 0, inside = false;
  return patch.split('\n').map(text => {
    const header = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(text);
    if (header) {
      oldLine = Number(header[1]); newLine = Number(header[2]); inside = true;
    } else if (inside) {
      if (text.startsWith('+')) return {text,number:newLine++,side:'new'};
      if (text.startsWith('-')) return {text,number:oldLine++,side:'old'};
      if (text.startsWith(' ')) { oldLine++; return {text,number:newLine++,side:'new'}; }
    }
    return {text};
  });
}

export function ReviewPatch({patch,path,append}: {patch:string;path:string;append:(text:string)=>void}) {
  const [selection,select] = useState<PatchLine>();
  const [body,setBody] = useState('');
  const [editing,setEditing] = useState(false);
  const lines = useMemo(() => patch.length <= 120_000 ? readLines(patch) : undefined,[patch]);
  function annotate(line?:PatchLine) {select(line);setEditing(true);}
  function transfer() {
    if (!body.trim()) return;
    const location = selection ? 'Line: '+selection.number+' ('+(selection.side==='old'?'original':'modified')+')' : 'Scope: file';
    // Keep the file/line/comment handoff and attach the text the user actually reviewed.
    append(['File: '+path, location, ...(selection ? ['Excerpt: '+selection.text.slice(1)] : []),
      'User comment: '+JSON.stringify(body.trim())].join('\n'));
  }
  return <>
    <pre className="review-patch">{lines ? lines.map((line,i) => {
      const color = line.side && line.text.startsWith('+') ? 'added' : line.side==='old' ? 'removed' : undefined;
      return <span key={i} className={color}>{line.number !== undefined &&
        <button className="diff-line-number" aria-label={'为'+(line.side==='old'?'原':'新')+'文件第 '+line.number+' 行添加意见'}
          aria-pressed={selection===line && editing} onClick={()=>annotate(line)}>{line.number}</button>}{line.text}{'\n'}</span>;
    }) : patch}</pre>
    <Button onClick={()=>annotate()}>添加文件意见</Button>
    {editing && <Flex vertical gap="small">
      <label>审查意见{selection ? ' · '+(selection.side==='old'?'原文件':'新文件')+'第 '+selection.number+' 行' : ' · 整个文件'}
        <Input.TextArea aria-label="审查意见" autoFocus autoSize={{minRows:2,maxRows:6}} value={body} onChange={e=>setBody(e.target.value)}/>
      </label>
      <Button disabled={!body.trim()} onClick={transfer}>加入工作区会话草稿</Button>
    </Flex>}
  </>;
}
