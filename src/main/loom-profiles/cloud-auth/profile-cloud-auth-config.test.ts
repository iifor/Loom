import { afterEach, describe, expect, it } from 'vitest'
import { installFakeAppEnvironment } from '../../../../config/scripts/test-runtime/environment/vitest-host-ports-setup'
import { hasAppEnvironment } from '../../../shared/app-lifecycle/app-environment'
import {
  allowsPlaintextLoomCloudSession,
  getLoomCloudAuthConfig,
  getLoomPushGatewayUrl,
  isLoomCloudDevAuthEnabled
} from './profile-cloud-auth-config'

const DEV_OVERRIDES = {
  LOOM_CLOUD_API_URL: 'http://127.0.0.1:8787',
  LOOM_CLOUD_CLIENT_ID: 'local-client',
  LOOM_CLOUD_DEV_AUTH: '1',
  LOOM_CLOUD_ALLOW_PLAINTEXT_SESSION: '1'
}

describe('Loom cloud auth config read from the installed app environment', () => {
  afterEach(() => installFakeAppEnvironment())

  it('refuses dev auth, plaintext sessions and HTTP endpoints in a packaged host', () => {
    installFakeAppEnvironment({ isPackaged: () => true })

    expect(isLoomCloudDevAuthEnabled(DEV_OVERRIDES)).toBe(false)
    expect(allowsPlaintextLoomCloudSession(DEV_OVERRIDES)).toBe(false)
    expect(getLoomCloudAuthConfig(DEV_OVERRIDES)).toEqual({
      configured: false,
      setupMessage: 'Loom Cloud sign-in is not configured for this build.'
    })
    expect(getLoomPushGatewayUrl({ LOOM_PUSH_GATEWAY_URL: 'http://127.0.0.1:9000' })).toBe(
      'https://push.onorca.dev'
    )
    expect(getLoomCloudAuthConfig({})).toMatchObject({
      configured: true,
      config: { apiBaseUrl: 'https://login.onorca.dev', clientId: 'loom-desktop' }
    })
  })

  it('allows the dev overrides in an unpackaged host', () => {
    installFakeAppEnvironment({ isPackaged: () => false })

    expect(isLoomCloudDevAuthEnabled(DEV_OVERRIDES)).toBe(true)
    expect(allowsPlaintextLoomCloudSession(DEV_OVERRIDES)).toBe(true)
    expect(getLoomCloudAuthConfig(DEV_OVERRIDES)).toMatchObject({
      configured: true,
      config: { apiBaseUrl: 'http://127.0.0.1:8787', clientId: 'local-client' }
    })
    expect(getLoomCloudAuthConfig({})).toMatchObject({ configured: false })
  })

  it('ignores LOOM_CLOUD_* env overrides in a packaged managed host', () => {
    installFakeAppEnvironment({ isPackaged: () => true })

    expect(
      getLoomCloudAuthConfig(
        {
          LOOM_CLOUD_API_URL: 'https://spoofed.example.com',
          LOOM_CLOUD_CLIENT_ID: 'spoofed-client'
        },
        true,
        true
      )
    ).toMatchObject({
      configured: true,
      config: {
        apiBaseUrl: 'https://login.onorca.dev',
        authorizeEndpoint: 'https://login.onorca.dev/v1/desktop/auth/authorize',
        clientId: 'loom-desktop'
      }
    })
  })

  it('reads as unpackaged when no app environment is installed, as a bare Node import did', () => {
    // Test setup installs a fake environment, and there is no uninstall API.
    Reflect.deleteProperty(globalThis, Symbol.for('loom.host.appEnvironment'))
    expect(hasAppEnvironment()).toBe(false)

    expect(isLoomCloudDevAuthEnabled(DEV_OVERRIDES)).toBe(true)
    expect(getLoomCloudAuthConfig({})).toMatchObject({ configured: false })
  })
})
