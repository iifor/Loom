// No `node:module` import here: `loom plugin test` loads this on Node 20.6, which has no registerHooks.

export const isLoomSpecifier = (specifier: string): boolean =>
  specifier === 'loom' || specifier.startsWith('loom/')

/** Why a worker cannot import `loom` at run time; `loom plugin test` says the same. */
export function pluginWorkerLoomImportMessage(specifier: string): string {
  return `cannot import "${specifier}" at run time: it only provides types. Write \`import type { LoomWorkerApi } from 'loom/worker'\` and use the \`loom\` object passed to activate(loom).`
}
