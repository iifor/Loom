import { afterEach, expect, it, vi } from 'vitest'
import type { LoomCloudCapabilities } from '../../../shared/loom-profiles/loom-cloud-capabilities'
import type { LoomCloudSession } from '../cloud-session/profile-cloud-session-store'
import { getLoomCloudAuthConfig } from './profile-cloud-auth-config'
import {
  refreshLoomCloudCapabilities,
  refreshLoomCloudSession,
  uploadDesktopReportAfterCapabilityRefresh
} from './profile-cloud-client'

vi.mock('../../../shared/app-lifecycle/app-environment', () => ({
  hasAppEnvironment: () => true,
  getAppEnvironment: () => ({ getVersion: () => '4.2.0' })
}))
vi.mock('../../plugins/catalog/required-plugin-failures', () => ({
  getRequiredPluginFailureHeader: () => 'acme.theme'
}))

afterEach(() => vi.unstubAllGlobals())

it('keeps device data off authorization requests and only uploads after fresh opt-in', async () => {
  const configState = getLoomCloudAuthConfig(
    { LOOM_CLOUD_API_URL: 'https://auth.example.test', LOOM_CLOUD_CLIENT_ID: 'loom-desktop' },
    false
  )
  if (!configState.configured) {
    throw new Error('Missing fixture config')
  }
  const { config } = configState
  const optedIn: LoomCloudCapabilities = {
    flags: { team_settings: true, 'desktop.deviceReporting': true },
    refreshedAt: 1,
    teamPolicy: { orgIds: ['org_team'], reportingOrgIds: ['org_team'] }
  }
  const session: LoomCloudSession = {
    accessToken: 'fixture-access',
    refreshToken: 'fixture-refresh',
    expiresAt: 10_000,
    capabilities: optedIn
  }
  const cloud = { cloudProfileId: 'desktop', userId: 'member', email: 'member@example.test' }
  const sent: Headers[] = []
  let capabilities: LoomCloudCapabilities = optedIn
  vi.stubGlobal('fetch', async (_url: string, request: RequestInit) => {
    sent.push(new Headers(request.headers))
    return Response.json({ ...session, cloud, capabilities })
  })

  await refreshLoomCloudSession(config, session)
  for (const teamPolicy of [
    undefined,
    { orgIds: ['org_team'] },
    { orgIds: ['org_team'], reportingOrgIds: [] }
  ]) {
    capabilities = teamPolicy ? { ...optedIn, teamPolicy } : { flags: {}, refreshedAt: 2 }
    const fresh = await refreshLoomCloudCapabilities(config, session)
    await uploadDesktopReportAfterCapabilityRefresh(config, session, fresh.capabilities)
  }
  capabilities = { ...optedIn, flags: { team_settings: true } }
  const legacy = await refreshLoomCloudCapabilities(config, session)
  await uploadDesktopReportAfterCapabilityRefresh(config, session, legacy.capabilities)
  expect(sent).toHaveLength(5)
  for (const headers of sent) {
    expect(headers.has('x-loom-client')).toBe(false)
    expect(headers.has('x-loom-app-version')).toBe(false)
    expect(headers.has('x-loom-required-plugin-failures')).toBe(false)
  }

  capabilities = optedIn
  const fresh = await refreshLoomCloudCapabilities(config, session)
  await uploadDesktopReportAfterCapabilityRefresh(config, session, fresh.capabilities)
  expect(sent).toHaveLength(7)
  const [authorizationCheck, report] = sent.slice(5)
  expect(authorizationCheck?.has('x-loom-client')).toBe(false)
  expect(report?.get('x-loom-client')).toMatch(/^v=4\.2\.0; os=/)
  expect(report?.get('x-loom-required-plugin-failures')).toBe('acme.theme')
  expect(report?.get('authorization')).toBe('Bearer fixture-access')
})
