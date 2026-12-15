import { useEffect, useRef, useState } from 'react'
import {
  isPluginUiLanguage,
  normalizeUiLanguage,
  type UiLanguage
} from '../../../../shared/i18n/ui-language'
import { useTranslate } from '@/i18n/use-translate'

import { useAppStore } from '@/store'

import {
  restorePreviousUiLanguage,
  selectUiLanguage,
  showLanguageChanged
} from './language-selection'

export function useUiLanguageSelection({
  onClose,
  disabled
}: {
  onClose: () => void
  disabled: boolean
}) {
  const t = useTranslate()
  const [selecting, setSelecting] = useState<UiLanguage | null>(null)
  const [error, setError] = useState<string | null>(null)
  const selectionPending = useRef(false)
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  const choose = async (language: UiLanguage, name: string): Promise<void> => {
    if (selectionPending.current || disabled) {
      return
    }
    selectionPending.current = true
    setSelecting(language)
    setError(null)
    try {
      if (await selectUiLanguage(language, () => mounted.current)) {
        if (isPluginUiLanguage(language)) {
          showLanguageChanged(name)
        }
        if (mounted.current) {
          onClose()
        }
      }
    } catch {
      if (mounted.current) {
        setError(t('languages.changeFailed', 'Could not change language. Try again.'))
      }
    }
    selectionPending.current = false
    if (mounted.current) {
      setSelecting(null)
    }
  }
  const restore = async (): Promise<void> => {
    if (selectionPending.current || disabled) {
      return
    }
    selectionPending.current = true
    // Why the real target: marking English busy would spin the wrong row when restoring System.
    setSelecting(
      normalizeUiLanguage(useAppStore.getState().settings?.uiLanguageBeforePlugin ?? 'en')
    )
    setError(null)
    try {
      await restorePreviousUiLanguage(() => mounted.current)
    } catch {
      if (mounted.current) {
        setError(t('languages.changeFailed', 'Could not change language. Try again.'))
      }
    }
    selectionPending.current = false
    if (mounted.current) {
      setSelecting(null)
    }
  }
  return { selecting, error, choose, restore }
}
