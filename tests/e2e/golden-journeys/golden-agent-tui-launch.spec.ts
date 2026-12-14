import { test } from '../desktop/electron-fixtures/loom-app'
import { expect } from '@stablyai/playwright-test'
import {
  configureGoldenStubAgent,
  getGoldenStubAgentLaunchEnv,
  launchGoldenStubAgentFromNewTab
} from './golden-stub-agent'
import {
  ensureTerminalVisible,
  waitForActiveWorktree,
  waitForSessionReady
} from '../desktop/renderer-probes/store'
import { focusActiveTerminalInput } from '../terminal/input/terminal'
import { getTerminalContent } from '../terminal/layout/terminal-pane-identity'

test.use({ launchEnv: getGoldenStubAgentLaunchEnv() })

test('launches an agent TUI with a live multiline composer', async ({ loomPage }) => {
  await waitForSessionReady(loomPage)
  await waitForActiveWorktree(loomPage)
  await ensureTerminalVisible(loomPage)
  await configureGoldenStubAgent(loomPage)
  await launchGoldenStubAgentFromNewTab(loomPage)

  const activeTab = loomPage.locator('[data-testid="sortable-tab"][data-active="true"]')
  await expect(activeTab).toHaveAttribute('data-tab-title', /Codex|Golden Stub Agent/i)

  await focusActiveTerminalInput(loomPage)
  await loomPage.keyboard.type('hello from e2e')
  await loomPage.keyboard.press('Shift+Enter')
  await loomPage.keyboard.type('second line')

  await expect
    .poll(() => getTerminalContent(loomPage), { timeout: 10_000 })
    .toContain('> hello from e2e\r\n  second line')
  expect(await getTerminalContent(loomPage)).not.toContain('GOLDEN_STUB_AGENT_SUBMITTED')
})
