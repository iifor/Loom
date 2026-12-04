import { useEffect, useRef, useState } from 'react';
import { Alert, Button } from 'antd';
import { Channel, invoke } from '@tauri-apps/api/core';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import '@xterm/xterm/css/xterm.css';
import { palettes } from '../../theme/palettes';
import { useWorkbenchTheme } from '../../theme/WorkbenchTheme';
import './tools.css';

type Output = {kind:'data';value:number[]} | {kind:'exit';value:number|null};
export default function TerminalPanel({directory,workspace}: {directory:string; workspace?:string}) {
  const host=useRef<HTMLDivElement>(null);
  const terminal=useRef<Terminal>(null);
  const { id: paletteId } = useWorkbenchTheme();
  const [revision, restart]=useState(0);
  const [state,setState]=useState('');
  useEffect(()=>{
    const element=host.current!;
    const term=new Terminal({cols:90,rows:24,scrollback:5000,fontSize:13,fontFamily:'ui-monospace, Menlo, monospace'});
    terminal.current=term;
    const fit=new FitAddon(); term.loadAddon(fit); term.open(element);
    let active=true, id:string|undefined, ended=false;
    let inputQueue=Promise.resolve();
    const report=(e:unknown)=>{if(active && !ended)setState(String(e));};
    const channel=new Channel<Output>();
    channel.onmessage=event=>{
      if(!active)return;
      if(event.kind==='data')term.write(new Uint8Array(event.value));
      else {ended=true;setState('终端已退出'+(event.value===null?'':' · '+event.value));}
    };
    const observer=new ResizeObserver(()=>{if(element.clientWidth && element.clientHeight)fit.fit();});
    observer.observe(element);
    const resized=term.onResize(({cols,rows})=>{if(id && !ended)void invoke('resize_terminal',{id,cols,rows}).catch(report);});
    const input=term.onData(data=>{if(id && !ended)inputQueue=inputQueue.then(()=>invoke<void>('write_terminal',{id,data})).catch(report);});
    setState('');
    if(element.clientWidth && element.clientHeight)fit.fit();
    void invoke<string>('open_terminal',{directory,workspace,cols:term.cols,rows:term.rows,output:channel}).then(async result=>{
      if(!active){await invoke('close_terminal',{id:result});return;}
      id=result;
      if(!ended){await invoke('resize_terminal',{id,cols:term.cols,rows:term.rows}); if(element.clientWidth)term.focus();}
    }).catch(report);
    return ()=>{active=false;observer.disconnect();input.dispose();resized.dispose();terminal.current=null;term.dispose();if(id) void invoke('close_terminal',{id}).catch(()=>{});};
  },[directory,workspace,revision]);
  useEffect(()=>{
    const p=palettes[paletteId];
    if (terminal.current) terminal.current.options.theme={
      background:p.surface, foreground:p.text, cursor:p.primary.base, cursorAccent:p.surface, selectionBackground:p.primary.border,
    };
  },[paletteId,directory,workspace,revision]);
  return <section className="interactive-terminal" aria-label="本机终端">
    {state && <Alert title={state} action={<Button onClick={()=>restart(n=>n+1)}>重新打开终端</Button>}/>}
    <div ref={host} className="terminal-host"/>
  </section>;
}
