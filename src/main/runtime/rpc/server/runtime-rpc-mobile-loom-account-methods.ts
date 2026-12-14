/** The host's own Loom account sign-in, which a phone runs on the host it names; spread into the
 *  execution-host routes. Signing in/out needs the same power as running commands on the host. */
export const MOBILE_LOOM_ACCOUNT_RPC_METHODS = [
  'loomAccount.selectOrg',
  'loomAccount.signIn.cancel',
  'loomAccount.signIn.complete',
  'loomAccount.signIn.start',
  'loomAccount.signIn.wait',
  'loomAccount.signOut',
  'loomAccount.status',
  'loomAccount.subscribe',
  'loomAccount.unsubscribe'
] as const
