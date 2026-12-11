import type { UpdateStatus } from '../../shared/updater/update-status-types'

export type RegisteredUpdaterService = {
  getUpdateStatus: () => UpdateStatus
  isQuittingForUpdate: () => boolean
  isNativeUpdateInstallUnderWay: () => boolean
  applyTeamPolicyBeforeQuit: () => void
  applyAutomaticUpdatesSetting: () => void
}

let registered: RegisteredUpdaterService | null = null

export function registerUpdaterService(service: RegisteredUpdaterService): void {
  registered = service
}

export function isQuittingForUpdate(): boolean {
  return registered?.isQuittingForUpdate() ?? false
}

export function isNativeUpdateInstallUnderWay(): boolean {
  return registered?.isNativeUpdateInstallUnderWay() ?? false
}

export function applyTeamPolicyBeforeQuit(): void {
  registered?.applyTeamPolicyBeforeQuit()
}
