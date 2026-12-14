// Host-advertised: loomAccount.* lets a client sign this host's Loom account in and out.
export const LOOM_ACCOUNT_SERVER_SIGN_IN_RUNTIME_CAPABILITY =
  'loom-account.server-sign-in.v1' as const

// Host-advertised: `loomAccount.signIn.start` takes `approveInBrowser`, so nothing is pasted back.
export const LOOM_ACCOUNT_APPROVE_IN_BROWSER_RUNTIME_CAPABILITY =
  'loom-account.server-sign-in.approve-in-browser.v1' as const
