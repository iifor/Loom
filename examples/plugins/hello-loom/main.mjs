// Sample plugin runs in a lazily forked plain-Node worker; its default export receives commands, events and capability-gated host API.
export default function activate(loom) {
  loom.commands.register('hello-ping', async () => {
    const stored = await loom.host.call('storage.get', { key: 'pings' })
    const count = (typeof stored?.value === 'number' ? stored.value : 0) + 1
    await loom.host.call('storage.set', { key: 'pings', value: count })
    // A string result is shown as-is in Loom; objects are shown as JSON.
    return count === 1 ? 'Pong! First ping.' : `Pong! ${count} pings so far.`
  })

  loom.events.on('workspace.created', async (payload) => {
    loom.log(`${payload.kind} created: ${payload.workspaceId} at ${payload.path}`)
    await loom.host.call('notifications.show', {
      title: 'Workspace created',
      body: payload.path
    })
  })

  loom.events.on('agent.status.changed', (payload) => {
    loom.log(`agent status: ${payload.state} in ${payload.workspaceId ?? 'unknown workspace'}`)
  })
}
