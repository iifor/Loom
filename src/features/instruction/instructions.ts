import { useQuery } from '@tanstack/react-query';
import { invoke, isTauri } from '@tauri-apps/api/core';
import exampleYaml from '../../../templates/subscription.yaml?raw';

export interface Instruction {
  id: string;
  name: string;
  body: string;
  revision: number;
  archived: boolean;
}
export type InstructionSource = string | { text: string };
export const instructionKey = ['instruction-library'];
const storageKey = 'ifor-workbench.instructions';

async function readLibrary(): Promise<Instruction[]> {
  if (isTauri()) return invoke('list_instructions');
  const saved = localStorage.getItem(storageKey);
  if (saved) return JSON.parse(saved);
  const { parse } = await import('yaml');
  const template: {steps: {key:string; prompt:string; instructions:string[]}[]} = parse(exampleYaml);
  return template.steps.map(s => ({
    id:s.instructions[0], name:s.key, body:s.prompt, archived:false, revision:1,
  }));
}

export function useInstructions() {
  return useQuery({queryKey:instructionKey, queryFn:readLibrary});
}

export async function saveInstruction(item: Instruction): Promise<Instruction[]> {
  if (isTauri()) return invoke('save_instruction', {instruction:item});
  const items = await readLibrary();
  const old = items.find(i => i.id === item.id);
  if ((old?.revision ?? 0) !== item.revision || old?.archived) throw new Error('指令已变更，请返回列表后重新打开');
  if (!item.archived && items.some(i => !i.archived && i.id !== item.id && i.name === item.name)) throw new Error('指令名称已存在');
  const next = {...item, revision:item.revision + 1};
  const updated = old ? items.map(i => i === old ? next : i) : [...items, next];
  localStorage.setItem(storageKey, JSON.stringify(updated));
  return updated;
}
