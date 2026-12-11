import { GoogleConnect, installGoogleConnect } from '../google/google-connect'
import type { OrcadRelay } from './orcad-relay'
import type { BackendServiceCleanup } from '../backend/service-composition'
import { orcadServedProfileId } from './orcad-served-profile'
import type * as OrcadConnector from './orcad-connector'

/** The daemon's host-key relay and Google login. */
export async function installOrcadRelay(
  runtime: { serveOrcaProfile: (profileId: string) => void },
  registerCleanup: (cleanup: BackendServiceCleanup) => void
): Promise<OrcadRelay> {
  const { createOrcadRelay } = await import('./orcad-relay')
  const relay = createOrcadRelay(registerCleanup)
  const profileId = orcadServedProfileId()
  if (profileId) {
    runtime.serveOrcaProfile(profileId)
  }
  installGoogleConnect(new GoogleConnect())
  registerCleanup(() => installGoogleConnect(null))
  return relay
}

/** The daemon's connector host, loaded on first use like its relay. */
export async function installOrcadConnectorHost(
  ...args: Parameters<typeof OrcadConnector.installOrcadConnector>
): Promise<ReturnType<typeof OrcadConnector.installOrcadConnector>> {
  const { installOrcadConnector } = await import('./orcad-connector')
  return installOrcadConnector(...args)
}
