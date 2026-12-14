// The Loom profile this loomd opened at startup, which it serves for the process's life.

let served: string | null = null

export function recordLoomdServedProfile(profileId: string): void {
  served = profileId
}

/** Null before a profile opens: nothing is served yet. */
export function loomdServedProfileId(): string | null {
  return served
}
