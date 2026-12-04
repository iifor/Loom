import { invoke } from '@tauri-apps/api/core';

const mimeExtensions = new Map([
  ['image/png', 'png'], ['image/jpeg', 'jpg'], ['image/webp', 'webp'], ['image/gif', 'gif'],
]);
const extensions = new Set([...mimeExtensions.values(), 'jpeg']);
export const acceptedImages = [...extensions].map(ext => '.' + ext).join(',');

export interface DraftImage { id: string; file: File; ext: string }
// Pasted images are staged into the app cache; picked files keep their own absolute paths, which the local Agent reads directly.
export interface MessageDraft { text: string; images: DraftImage[]; files: string[] }
export const emptyDraft: MessageDraft = { text: '', images: [], files: [] };
export const hasContent = (draft: MessageDraft) => !!draft.text.trim() || draft.images.length > 0 || draft.files.length > 0;
export const hasAttachments = (draft: MessageDraft) => draft.images.length > 0 || draft.files.length > 0;

export function draftImage(file: File): DraftImage {
  const ext = mimeExtensions.get(file.type) ?? file.name.split('.').at(-1)?.toLowerCase();
  if (!ext || !extensions.has(ext)) throw new Error('仅支持 PNG、JPEG、WebP 和 GIF 图片');
  if (!file.size) throw new Error('图片文件为空');
  if (file.size > 15 * 1024 * 1024) throw new Error('单张图片最多支持 15 MiB');
  return { id: crypto.randomUUID(), file, ext };
}

// A failed send can be retried with the same files without copying them twice.
const staged = new WeakMap<File, Promise<string>>();
async function localPath({ file, ext }: DraftImage) {
  let path = staged.get(file);
  if (!path) {
    path = file.arrayBuffer().then(bytes => invoke<string>('stage_task_image', bytes, {
      headers: { 'x-image-extension': ext },
    })).catch(reason => {
      staged.delete(file);
      throw file.name + '：' + (typeof reason === 'string' ? reason : '无法暂存图片');
    });
    staged.set(file, path);
  }
  return path;
}

export async function promptWithAttachments(draft: MessageDraft): Promise<string> {
  if (!hasAttachments(draft)) return draft.text;
  const images: string[] = [];
  for (const image of draft.images) images.push(await localPath(image));
  return [
    draft.text.trimEnd(),
    ...(images.length ? ['请查看以下本地图片：', ...images] : []),
    ...(draft.files.length ? ['请查看以下本地文件：', ...draft.files] : []),
  ].filter(Boolean).join('\n');
}
