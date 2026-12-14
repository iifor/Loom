import { hostname } from 'node:os'
import type { LoomSignInServer } from '../../shared/bots/host-loom-sign-in'

/** This host's name for its signed-out copy when it is a headless Loom server (`loom serve`, loomd),
 *  as `loom auth login` names it; null on a computer with Loom's window. */
export function loomSignInServer(runtime: { servesWithoutWindow(): boolean }): LoomSignInServer {
  return runtime.servesWithoutWindow() ? hostname().slice(0, 256) : null
}
