import type { ComponentProps } from 'react'
import { useAppStore } from '@/store'
import { NativeChatComposerWorkspace } from './NativeChatComposerWorkspace'

export function NativeChatComposerDetails({
  trailing,
  ...props
}: ComponentProps<typeof NativeChatComposerWorkspace>): React.JSX.Element | null {
  const shown = useAppStore((state) => state.settings?.nativeChatComposerDetails === true)
  if (!shown && !trailing) {
    return null
  }
  return <NativeChatComposerWorkspace {...props} showDetails={shown} trailing={trailing} />
}
