import type * as core from './runtime-environment-managed-loomd-operations'
import { submitEnvironmentStoreCommand } from './runtime-environment-store-worker-client'

export async function addManagedLoomdEnvironment(
  ...args: Parameters<typeof core.addManagedLoomdEnvironment>
): Promise<ReturnType<typeof core.addManagedLoomdEnvironment>> {
  const reply = await submitEnvironmentStoreCommand({
    operation: 'addManagedLoomdEnvironment',
    args
  })
  if (reply.operation !== 'addManagedLoomdEnvironment') {
    throw new Error('Unexpected environment store response')
  }
  return reply.value
}

export async function removeManagedLoomdEnvironment(
  ...args: Parameters<typeof core.removeManagedLoomdEnvironment>
): Promise<ReturnType<typeof core.removeManagedLoomdEnvironment>> {
  const reply = await submitEnvironmentStoreCommand({
    operation: 'removeManagedLoomdEnvironment',
    args
  })
  if (reply.operation !== 'removeManagedLoomdEnvironment') {
    throw new Error('Unexpected environment store response')
  }
  return reply.value
}

export async function refreshManagedLoomdPairing(
  ...args: Parameters<typeof core.refreshManagedLoomdPairing>
): Promise<ReturnType<typeof core.refreshManagedLoomdPairing>> {
  const reply = await submitEnvironmentStoreCommand({
    operation: 'refreshManagedLoomdPairing',
    args
  })
  if (reply.operation !== 'refreshManagedLoomdPairing') {
    throw new Error('Unexpected environment store response')
  }
  return reply.value
}

export async function moveManagedLoomdLocalPort(
  ...args: Parameters<typeof core.moveManagedLoomdLocalPort>
): Promise<ReturnType<typeof core.moveManagedLoomdLocalPort>> {
  const reply = await submitEnvironmentStoreCommand({
    operation: 'moveManagedLoomdLocalPort',
    args
  })
  if (reply.operation !== 'moveManagedLoomdLocalPort') {
    throw new Error('Unexpected environment store response')
  }
  return reply.value
}

export async function recordManagedLoomdMigration(
  ...args: Parameters<typeof core.recordManagedLoomdMigration>
): Promise<ReturnType<typeof core.recordManagedLoomdMigration>> {
  const reply = await submitEnvironmentStoreCommand({
    operation: 'recordManagedLoomdMigration',
    args
  })
  if (reply.operation !== 'recordManagedLoomdMigration') {
    throw new Error('Unexpected environment store response')
  }
  return reply.value
}
