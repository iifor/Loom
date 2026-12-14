import { z } from 'zod'
import { lazyZodSchema } from '../../../shared/schema/lazy-zod-schema'
import {
  DELEGATED_RUNTIME_DEVICE_SYNC_METHOD,
  DELEGATED_RUNTIME_DEVICE_SYNC_MAX_CLIENTS,
  DELEGATED_RUNTIME_DEVICE_SYNC_ORIGIN_RUNTIME_CAPABILITY,
  DELEGATED_CLIENTS_RUNTIME_CAPABILITY,
  DELEGATED_RUNTIME_DEVICES_RUNTIME_CAPABILITY,
  type DelegatedClient
} from '../../../shared/remote-runtime/pairing/delegated-runtime-device-contract'
import { RemoteRuntimeClientError } from '../../../shared/remote-runtime/remote-runtime-client-error'
import type { MobileDesktopRelayHost, MobileDesktopRelayHosts } from './mobile-desktop-relay-hosts'
import { getAppEnvironment } from '../../../shared/app-lifecycle/app-environment'
import { pairedDesktopInstanceId } from '../../ipc/runtime-environments/connections/paired-desktop-instance-id'
import { relayedClientKey, unavailable, type RelayedPhone } from './mobile-desktop-relay-link'

const SyncResultSchema = lazyZodSchema(() =>
  z.object({
    devices: z.array(z.object({ clientKey: z.string(), deviceId: z.string(), token: z.string() }))
  })
)
const StatusCapabilitiesSchema = lazyZodSchema(() =>
  z.object({ capabilities: z.array(z.string()).optional() })
)

export type DelegatedClientGrant = { deviceId: string; token: string }

/** Memory-only sync outcome; recovery requires another sync. */
export type DelegatedClientGrants =
  | { kind: 'update-needed'; fence: string }
  | {
      kind: 'ready'
      fence: string
      grants: ReadonlyMap<string, DelegatedClientGrant>
      // Asked but ungranted clients wait for the next sync.
      asked: ReadonlySet<string>
      // Host-revoked tokens remain refused until the next sync.
      refused: Set<string>
    }

export async function syncDelegatedClientGrants(
  hosts: MobileDesktopRelayHosts,
  host: MobileDesktopRelayHost,
  clients: readonly DelegatedClient[],
  // Runs once the server can mint clients, before the sync that may mint one goes out.
  beforeSync: () => Promise<void> = async () => {}
): Promise<DelegatedClientGrants> {
  const status = await hosts.call(host, 'status.get', undefined)
  if (!status.ok) {
    throw new RemoteRuntimeClientError('remote_runtime_unavailable', status.error.message)
  }
  const capabilities = StatusCapabilitiesSchema.safeParse(status.result).data?.capabilities ?? []
  if (
    !capabilities.includes(DELEGATED_CLIENTS_RUNTIME_CAPABILITY) ||
    !capabilities.includes(DELEGATED_RUNTIME_DEVICES_RUNTIME_CAPABILITY)
  ) {
    return { kind: 'update-needed', fence: host.fence }
  }
  await beforeSync()
  const response = await hosts.call(host, DELEGATED_RUNTIME_DEVICE_SYNC_METHOD, {
    clients: clients.slice(0, DELEGATED_RUNTIME_DEVICE_SYNC_MAX_CLIENTS),
    // Names this installation, so the host drops only its clients on a row other desktops share.
    ...(capabilities.includes(DELEGATED_RUNTIME_DEVICE_SYNC_ORIGIN_RUNTIME_CAPABILITY)
      ? { clientInstanceId: await pairedDesktopInstanceId(getAppEnvironment().getPath('userData')) }
      : {})
  })
  if (!response.ok) {
    throw new RemoteRuntimeClientError('remote_runtime_unavailable', response.error.message)
  }
  const result = SyncResultSchema.safeParse(response.result)
  if (!result.success) {
    throw new RemoteRuntimeClientError(
      'invalid_runtime_response',
      'Remote Loom runtime returned an invalid delegated device sync.'
    )
  }
  return {
    kind: 'ready',
    fence: host.fence,
    grants: new Map(
      result.data.devices.map((device) => [
        device.clientKey,
        { deviceId: device.deviceId, token: device.token }
      ])
    ),
    asked: new Set(clients.map((phone) => phone.clientKey)),
    refused: new Set()
  }
}

/** The grant a relayed phone or client opens its host socket with, or why it may not. */
export function relayedGrantOf(
  grants: DelegatedClientGrants,
  phone: Pick<RelayedPhone, 'deviceId' | 'clientKey' | 'delegatedScope'>
): { grant: DelegatedClientGrant; refused: Set<string> } {
  if (phone.delegatedScope !== 'runtime') {
    throw unavailable('This client cannot access the host.')
  }
  if (grants.kind === 'update-needed') {
    throw unavailable(
      'The WSL host needs a Loom update to open its workspaces from another computer.'
    )
  }
  const key = relayedClientKey(phone)
  const grant = grants.grants.get(key)
  if (!grant || grants.refused.has(key)) {
    throw unavailable('The server does not accept this client.')
  }
  return { grant, refused: grants.refused }
}
