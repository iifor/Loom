import { test } from '../desktop/electron-fixtures/loom-app'
import { expect } from '@stablyai/playwright-test'
import {
  configureGoldenStubAgent,
  getGoldenStubAgentLaunchEnv,
  GOLDEN_STUB_EXIT_MARKER,
  launchGoldenStubAgentFromNewTab
} from './golden-stub-agent'
import {
  ensureTerminalVisible,
  waitForActiveWorktree,
  waitForSessionReady
} from '../desktop/renderer-probes/store'
import { waitForRestoredTerminalInputReady } from '../terminal/readiness/restored-terminal-input-readiness'
import { focusActiveTerminalInput, waitForActivePanePtyId } from '../terminal/input/terminal'
import { waitForTerminalOutput } from '../terminal/layout/terminal-pane-operations'
import { createTerminalTabFromMenu } from '../terminal/layout/terminal-tab-menu'

test.use({ launchEnv: getGoldenStubAgentLaunchEnv() })

// Split the marker so terminal input echo cannot impersonate successful shell execution.
function buildSplitMarkerEcho(prefix: string, suffix: string): { command: string; marker: string } {
  const command =
    process.platform === 'win32'
      ? `Write-Output ('${prefix}' + '${suffix}')`
      : `echo "${prefix}""${suffix}"`
  return { command, marker: `${prefix}${suffix}` }
}

test('opens a clean live shell after an agent exits', async ({ loomPage }) => {
  await waitForSessionReady(loomPage)
  await waitForActiveWorktree(loomPage)
  await ensureTerminalVisible(loomPage)
  await configureGoldenStubAgent(loomPage)
  await launchGoldenStubAgentFromNewTab(loomPage)

  await loomPage.keyboard.type('exit')
  await loomPage.keyboard.press('Enter')
  await waitForTerminalOutput(loomPage, GOLDEN_STUB_EXIT_MARKER, 15_000)

  const tabsBeforeShell = await loomPage.locator('[data-testid="sortable-tab"]').count()
  await createTerminalTabFromMenu(loomPage)
  await expect(loomPage.locator('[data-testid="sortable-tab"]')).toHaveCount(tabsBeforeShell + 1)
  const shellPtyId = await waitForActivePanePtyId(loomPage)
  // A bound pane can precede transport readiness; wait or marker keystrokes may be dropped.
  expect(await waitForRestoredTerminalInputReady(loomPage, shellPtyId)).toBe(true)

  const afterAgent = buildSplitMarkerEcho('after-', 'agent')
  await focusActiveTerminalInput(loomPage)
  await loomPage.keyboard.type(afterAgent.command)
  await loomPage.keyboard.press('Enter')
  await waitForTerminalOutput(loomPage, afterAgent.marker, 15_000)

  const afterShiftEnter = buildSplitMarkerEcho('after-shift-', 'enter')
  await loomPage.keyboard.press('Shift+Enter')
  await loomPage.keyboard.type(afterShiftEnter.command)
  await loomPage.keyboard.press('Enter')
  await waitForTerminalOutput(loomPage, afterShiftEnter.marker, 15_000)
  await expect(loomPage.locator('[data-testid="sortable-tab"]')).toHaveCount(tabsBeforeShell + 1)
})
