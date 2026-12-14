// #33849: an ~/.ssh/config host whose IdentityFile uses OpenSSH tokens connects with that key, not a password prompt.
// LOOM_E2E_LOOMD_CONVERT_HOST=docker; LOOM_E2E_LOOMD_CONVERT_TEMPLATE must be built for the Docker host.
import { copyFileSync, mkdtempSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { expect, test } from './helpers/loom-app'
import { waitForSessionReady } from './helpers/store'
import { managedServer } from './helpers/loomd-convert-flow'
import { openSshHostSettings, seedIsolatedSshConfig } from './helpers/ssh-config-host-picker'
import {
  LOOMD_CONVERT_HOST_ENV,
  startLoomdConvertHost,
  type LoomdConvertHost
} from './helpers/loomd-convert-host'

const HOST = process.env[LOOMD_CONVERT_HOST_ENV]
const TEMPLATE_SOURCE = process.env.LOOM_E2E_LOOMD_CONVERT_TEMPLATE

test.skip(
  HOST !== 'docker' || !TEMPLATE_SOURCE,
  `Set ${LOOMD_CONVERT_HOST_ENV}=docker and LOOM_E2E_LOOMD_CONVERT_TEMPLATE`
)
test.use({
  seedTestRepo: false,
  loomAppExtraEnv: { LOOM_LOOMD_TEMPLATE_PATH: TEMPLATE_SOURCE ?? '', SSH_AUTH_SOCK: '' }
})

let host: LoomdConvertHost | null = null
let keyDir: string | null = null
test.afterEach(() => {
  host?.cleanup()
  host = null
  if (keyDir) {
    rmSync(keyDir, { recursive: true, force: true })
    keyDir = null
  }
})

test('an IdentityFile path with %r and %p tokens is the key Connect uses', async ({
  electronApp,
  loomPage
}, testInfo) => {
  // Starts a Docker host and installs Loom's server there.
  test.setTimeout(6 * 60_000)
  host = startLoomdConvertHost('docker', testInfo)
  keyDir = mkdtempSync(path.join(os.tmpdir(), 'loom-identity-tokens-'))
  // %r and %p expand to root and the mapped port; ssh -G prints them unexpanded.
  copyFileSync(host.input.identityFile!, path.join(keyDir, `id-root-${host.input.port}`))
  const alias = `loom-tokens-${host.input.port}`
  await seedIsolatedSshConfig(
    electronApp,
    [
      `Host ${alias}`,
      `  HostName ${host.input.host}`,
      `  Port ${host.input.port}`,
      '  User root',
      `  IdentityFile ${keyDir}/id-%r-%p`,
      '  IdentitiesOnly yes',
      ''
    ].join('\n')
  )
  await waitForSessionReady(loomPage)
  const targetId = await loomPage.evaluate(async (configHost) => {
    const { target } = await window.api.ssh.addTarget({
      target: {
        label: configHost,
        configHost,
        host: configHost,
        port: 22,
        username: '',
        source: 'ssh-config'
      }
    })
    return target.id
  }, alias)
  const section = await openSshHostSettings(loomPage)
  const card = section.locator(`[data-ssh-target-card][data-ssh-target-label="${alias}"]`)
  await card.hover()
  await card.getByRole('button', { name: 'Connect', exact: true }).click()
  await expect
    .poll(() => managedServer(loomPage, targetId), { timeout: 4 * 60_000 })
    .toMatchObject({ kind: 'managed' })
  await expect(loomPage.getByRole('dialog', { name: 'SSH Password' })).toHaveCount(0)
})
