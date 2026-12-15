import type {
  SkillCloudDownloadGrant,
  SkillCloudInstallTarget,
  SkillCloudOwnedShare,
  SkillCloudOperation,
  SkillCloudOptions,
  SkillCloudPackageDetails,
  SkillCloudPublishRequest,
  SkillCloudPublishResult,
  SkillCloudShare,
  SkillCloudVersion
} from '../../../shared/skills/sharing/skill-cloud-contract'

export class SkillCloudService {
  constructor(_userDataPath: string) {}
  async publish(
    _request: SkillCloudPublishRequest
  ): Promise<SkillCloudOperation<SkillCloudPublishResult>> {
    return { status: 'unconfigured', message: 'Cloud sharing is unavailable on this host.' }
  }
  async publishVersion(
    _request: SkillCloudPublishRequest
  ): Promise<SkillCloudOperation<SkillCloudVersion>> {
    return { status: 'unconfigured', message: 'Cloud sharing is unavailable on this host.' }
  }
  async createShare(
    _packageId: string,
    _request: SkillCloudOptions & {
      pinnedVersionId?: string
      idempotencyKey?: string
      signal?: AbortSignal
    }
  ): Promise<SkillCloudOperation<SkillCloudShare>> {
    return { status: 'unconfigured', message: 'Cloud sharing is unavailable on this host.' }
  }
  async resolveShare(
    _shareId: string,
    _options: SkillCloudOptions
  ): Promise<SkillCloudOperation<{ id: string; version: SkillCloudVersion }>> {
    return { status: 'unconfigured', message: 'Cloud sharing is unavailable on this host.' }
  }
  async createDownloadGrant(
    _shareId: string,
    _options: SkillCloudOptions & { versionId?: string; installTarget?: SkillCloudInstallTarget }
  ): Promise<SkillCloudOperation<SkillCloudDownloadGrant>> {
    return { status: 'unconfigured', message: 'Cloud sharing is unavailable on this host.' }
  }
  async createPackageVersionDownloadGrant(
    _packageId: string,
    _versionId: string,
    _options: SkillCloudOptions & { installTarget?: SkillCloudInstallTarget }
  ): Promise<SkillCloudOperation<SkillCloudDownloadGrant>> {
    return { status: 'unconfigured', message: 'Cloud sharing is unavailable on this host.' }
  }
  async getPackage(
    _packageId: string,
    _options: SkillCloudOptions
  ): Promise<SkillCloudOperation<SkillCloudPackageDetails>> {
    return { status: 'unconfigured', message: 'Cloud sharing is unavailable on this host.' }
  }
  async findOwnedPackageId(
    _name: string,
    _options: SkillCloudOptions
  ): Promise<SkillCloudOperation<string | null>> {
    return { status: 'unconfigured', message: 'Cloud sharing is unavailable on this host.' }
  }
  async listOwnedShares(
    _options: SkillCloudOptions
  ): Promise<SkillCloudOperation<SkillCloudOwnedShare[]>> {
    return { status: 'unconfigured', message: 'Cloud sharing is unavailable on this host.' }
  }
  async revokeShare(
    _shareId: string,
    _options: SkillCloudOptions
  ): Promise<SkillCloudOperation<void>> {
    return { status: 'unconfigured', message: 'Cloud sharing is unavailable on this host.' }
  }
  async deletePackage(
    _packageId: string,
    _options: SkillCloudOptions
  ): Promise<SkillCloudOperation<void>> {
    return { status: 'unconfigured', message: 'Cloud sharing is unavailable on this host.' }
  }
}
