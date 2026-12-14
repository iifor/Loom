import { expect, it } from 'vitest'
import { LoomRuntimeService } from '../../loom-runtime'

class CommandStartRuntime extends LoomRuntimeService {
  get trackedCommandStarts(): number {
    return this.commandStartedAtByPtyId.size
  }
}

it('forgets when a PTY’s command started once the PTY exits', async () => {
  const runtime = new CommandStartRuntime()
  runtime.onPtyData('pty-1', '\x1b]133;C\x07', 1)
  expect(runtime.trackedCommandStarts).toBe(1)

  await runtime.onPtyExit('pty-1', 0)
  expect(runtime.trackedCommandStarts).toBe(0)
})
