import * as z from 'zod'
import { lazyZodSchema } from '../../schema/lazy-zod-schema'

export const DELEGATED_RUNTIME_DEVICE_SYNC_METHOD = 'pairing.delegatedRuntimeDevice.sync'
export const DELEGATED_CLIENTS_RUNTIME_CAPABILITY = 'pairing.delegated-runtime-clients.v1' as const
// Why: older hosts' strict params refuse clientInstanceId; send it only to hosts advertising this.
export const DELEGATED_RUNTIME_DEVICE_SYNC_ORIGIN_RUNTIME_CAPABILITY =
  'pairing.delegated-runtime-clients-origin.v1' as const
export const DELEGATED_RUNTIME_DEVICES_RUNTIME_CAPABILITY =
  'pairing.delegated-runtime-devices.v1' as const
export const DELEGATED_RUNTIME_DEVICE_SYNC_MAX_CLIENTS = 32
export const DELEGATED_CLIENT_NAME_MAX_CHARS = 128

const DelegatedClientSchema = lazyZodSchema(() =>
  z
    .object({
      clientKey: z.string().min(1).max(128),
      name: z.string().min(1).max(DELEGATED_CLIENT_NAME_MAX_CHARS),
      scope: z.literal('runtime'),
      // A browser session of that client: the host marks its child so desktop-only gates refuse it.
      browser: z.literal(true).optional()
    })
    .strict()
)

export const DelegatedRuntimeDeviceSyncParamsSchema = lazyZodSchema(() =>
  z
    .object({
      clients: z
        .array(DelegatedClientSchema)
        .max(DELEGATED_RUNTIME_DEVICE_SYNC_MAX_CLIENTS)
        .refine(
          (clients) => new Set(clients.map((phone) => phone.clientKey)).size === clients.length,
          {
            message: 'duplicate clientKey'
          }
        ),
      // The syncing desktop installation: only its clients are dropped, whichever row minted them.
      clientInstanceId: z.string().min(1).max(128).optional()
    })
    .strict()
)

export type DelegatedClient = z.infer<typeof DelegatedClientSchema>
export type DelegatedRuntimeDeviceSyncParams = z.infer<
  typeof DelegatedRuntimeDeviceSyncParamsSchema
>

export type DelegatedRuntimeDeviceSyncResult = {
  devices: { clientKey: string; deviceId: string; token: string }[]
}
