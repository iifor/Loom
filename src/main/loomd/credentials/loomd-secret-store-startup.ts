import { join } from 'node:path'
import { prepareLoomdSecretStore } from '../host-runtime/loomd-host-adapters'

export async function prepareLoomdSecretStoreAndMigrate(userDataPath: string): Promise<void> {
  const { getSecretStore } = await import('../../../shared/secure-storage/secret-store')
  const { reportSecretProtectionGap } = await import('../../host/secret-protection-report')
  const { migratePlaintextCredentials, loomdCredentialRoot } =
    await import('./loomd-plaintext-credential-migration')
  // Keep sealing keys outside disposable LOOM_USER_DATA roots.
  if (await prepareLoomdSecretStore(loomdCredentialRoot(), userDataPath)) {
    await migratePlaintextCredentials(getSecretStore())
  }
  reportSecretProtectionGap({ dataFile: join(userDataPath, 'loom-data.json') })
}
