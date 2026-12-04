import { useQuery } from '@tanstack/react-query';
import { invoke, isTauri } from '@tauri-apps/api/core';
import exampleYaml from '../../../templates/subscription.yaml?raw';

export interface DeliveryFile { id?:string; filename:string; description?:string }
export interface Deliverable extends DeliveryFile { id:string; name:string; revision:number; archived:boolean }
export const deliveryKey = ['deliverable-library'];
const storage = 'ifor-workbench.deliverables';

async function list(): Promise<Deliverable[]> {
  if (isTauri()) return invoke('list_deliverables');
  const raw=localStorage.getItem(storage);
  if (raw) return JSON.parse(raw);
  const {parse}=await import('yaml');
  const {steps}=parse(exampleYaml) as {steps:{key:string;output:{files:{id:string;filename:string}[]}}[]};
  return [...steps.map(s=>({...s.output.files[0],name:s.key})),
    {id:'checklist',name:'验收清单',filename:'checklist.md'}].map(item=>({...item,description:'',revision:1,archived:false}));
}
export function useDeliverables() { return useQuery({queryKey:deliveryKey,queryFn:list}); }

export function filenameError(name:string) {
  if (!name.endsWith('.md') || name.length===3 || /[\\/:*?"<>|\u0000-\u001f\u007f]/u.test(name)
    || /^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])\s*\./i.test(name) || new TextEncoder().encode(name).length>255)
    return '请填写有效的 .md 文件名，例如 checklist.md';
}

export async function saveDeliverable(item:Deliverable): Promise<Deliverable[]> {
  if (isTauri()) return invoke('save_deliverable',{item});
  const items=await list();
  const old=items.find(i=>i.id===item.id);
  if ((old?.revision ?? 0)!==item.revision || old?.archived) throw Error('交付项已变更，请重新打开');
  if (!item.archived && items.some(i=>i.id!==item.id && !i.archived && (i.name===item.name || i.filename.toLowerCase()===item.filename.toLowerCase())))
    throw Error('名称或文件名已存在');
  const next={...item,revision:item.revision+1};
  const result=old ? items.map(i=>i.id===item.id ? next : i) : [...items,next];
  localStorage.setItem(storage,JSON.stringify(result));
  return result;
}
