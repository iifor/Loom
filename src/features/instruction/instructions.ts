import { useQuery } from '@tanstack/react-query';
import { flowApi, isTauri } from '../../api';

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
  if (isTauri()) return flowApi.listInstructions();
  const saved = localStorage.getItem(storageKey);
  if (saved) return JSON.parse(saved);
  return [
    { id: 'builtin-plan', name: '方案规划', body: '阅读需求及代码，提炼目标、边界与可验证验收条件，拆解为清晰的子任务清单。', archived: false, revision: 1 },
    { id: 'builtin-implement', name: '编码实现', body: '严格按照方案与目标文件范围修改代码，运行相关自测并汇报改动摘要与验证证据。', archived: false, revision: 1 },
    { id: 'builtin-review', name: '代码验收', body: '对照验收条件、代码 Diff 与验证证据逐项审查，明确指出缺陷或确认通过。', archived: false, revision: 1 },
  ];
}

export function useInstructions() {
  return useQuery({queryKey:instructionKey, queryFn:readLibrary});
}

export async function saveInstruction(item: Instruction): Promise<Instruction[]> {
  if (isTauri()) return flowApi.saveInstruction(item);
  const items = await readLibrary();
  const old = items.find(i => i.id === item.id);
  if ((old?.revision ?? 0) !== item.revision || old?.archived) throw new Error('指令已变更，请返回列表后重新打开');
  if (!item.archived && items.some(i => !i.archived && i.id !== item.id && i.name === item.name)) throw new Error('指令名称已存在');
  const next = {...item, revision:item.revision + 1};
  const updated = old ? items.map(i => i === old ? next : i) : [...items, next];
  localStorage.setItem(storageKey, JSON.stringify(updated));
  return updated;
}
