import { GoogleConnect, installGoogleConnect } from '../google/google-connect'
import type { LoomdRelay } from './loomd-relay'
import type { BackendServiceCleanup } from '../backend/service-composition'
import { loomdServedProfileId } from './loomd-served-profile'
import type * as LoomdConnector from './loomd-connector'

/** The daemon's host-key relay and Google login. */
export async function installLoomdRelay(
  runtime: { serveLoomProfile: (profileId: string) => void },
  registerCleanup: (cleanup: BackendServiceCleanup) => void
): Promise<LoomdRelay> {
  const { createLoomdRelay } = await import('./loomd-relay')
  const relay = createLoomdRelay(registerCleanup)
  const profileId = loomdServedProfileId()
  if (profileId) {
    runtime.serveLoomProfile(profileId)
  }
  installGoogleConnect(new GoogleConnect())
  registerCleanup(() => installGoogleConnect(null))
  return relay
}

/** The daemon's connector host, loaded on first use like its relay. */
export async function installLoomdConnectorHost(
  ...args: Parameters<typeof LoomdConnector.installLoomdConnector>
): Promise<ReturnType<typeof LoomdConnector.installLoomdConnector>> {
  const { installLoomdConnector } = await import('./loomd-connector')
  return installLoomdConnector(...args)
}
