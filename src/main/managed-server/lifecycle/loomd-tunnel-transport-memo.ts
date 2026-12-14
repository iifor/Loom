export type LoomdTunnelTransport = 'tcp_forward' | 'stdio_bridge'

const transports = new Map<string, LoomdTunnelTransport>()

export function rememberLoomdTunnelTransport(
  targetId: string,
  transport: LoomdTunnelTransport
): void {
  transports.set(targetId, transport)
}

export function knownLoomdTunnelTransport(targetId: string): LoomdTunnelTransport | null {
  return transports.get(targetId) ?? null
}
