import { useEffect } from 'react'
import { toast } from 'sonner'
import { defineFixture } from '../../component-fixtures/component-fixture'
import { Toaster } from '../ui/sonner'
import { showPerfNotice } from './perf-notice-toast'

function LoomChatHistoryTip(): React.JSX.Element {
  useEffect(() => {
    showPerfNotice({ id: 'loom-chat-history', bytes: 24_910_810_317 }, Date.now())
    return () => {
      toast.dismiss('perf-notice-loom-chat-history')
    }
  }, [])
  return (
    <div className="h-[180px]">
      <Toaster position="top-left" closeButton toastOptions={{ className: 'font-sans text-sm' }} />
    </div>
  )
}

function DiskAlmostFullTip(): React.JSX.Element {
  useEffect(() => {
    showPerfNotice({ id: 'disk-almost-full', freeBytes: Math.round(6.2 * 1024 ** 3) }, Date.now())
    return () => {
      toast.dismiss('perf-notice-disk-almost-full')
    }
  }, [])
  return (
    <div className="h-[180px]">
      <Toaster position="top-left" closeButton toastOptions={{ className: 'font-sans text-sm' }} />
    </div>
  )
}

export const loomChatHistory = defineFixture({
  width: 520,
  render: () => <LoomChatHistoryTip />,
  interact: async () => {
    const deadline = performance.now() + 3000
    while (
      document.querySelector('[data-sonner-toast]')?.getAttribute('data-mounted') !== 'true' &&
      performance.now() < deadline
    ) {
      await new Promise((resolve) => setTimeout(resolve, 50))
    }
  }
})

export const diskAlmostFull = defineFixture({
  width: 520,
  render: () => <DiskAlmostFullTip />,
  interact: async () => {
    const deadline = performance.now() + 3000
    while (
      document.querySelector('[data-sonner-toast]')?.getAttribute('data-mounted') !== 'true' &&
      performance.now() < deadline
    ) {
      await new Promise((resolve) => setTimeout(resolve, 50))
    }
  }
})
