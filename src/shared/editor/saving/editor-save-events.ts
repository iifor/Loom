export const LOOM_EDITOR_SAVE_DIRTY_FILES_EVENT = 'loom:editor-save-dirty-files'
export const LOOM_EDITOR_PREPARE_HOT_EXIT_EVENT = 'loom:editor-prepare-hot-exit'

export type EditorSaveDirtyFilesDetail = {
  claim: () => void
  resolve: () => void
  reject: (message: string) => void
}

export type EditorPrepareHotExitDetail = EditorSaveDirtyFilesDetail
