import type {
  ArtifactCloudOperation,
  ArtifactCloudOptions,
  ArtifactListOptions,
  ArtifactListPage,
  ArtifactListItem,
  ArtifactPublishedLink,
  ArtifactPublishResult,
  ArtifactWriteRequest
} from '../../shared/artifacts/artifacts'

export class ArtifactCloudService {
  constructor(_userDataPath: string, _isSharingEnabled: () => boolean) {}
  async list(_options: ArtifactListOptions): Promise<ArtifactCloudOperation<ArtifactListPage>> {
    return { status: 'unconfigured', message: 'Cloud sharing is unavailable on this host.' }
  }
  async getPublishedLink(
    _request: ArtifactCloudOptions & { sourceKey: string }
  ): Promise<ArtifactCloudOperation<ArtifactPublishedLink | null>> {
    return { status: 'unconfigured', message: 'Cloud sharing is unavailable on this host.' }
  }
  async share(_request: ArtifactWriteRequest): Promise<ArtifactCloudOperation<ArtifactListItem>> {
    return { status: 'unconfigured', message: 'Cloud sharing is unavailable on this host.' }
  }
  async publish(
    _request: ArtifactWriteRequest
  ): Promise<ArtifactCloudOperation<ArtifactPublishResult>> {
    return { status: 'unconfigured', message: 'Cloud sharing is unavailable on this host.' }
  }
  async update(_request: ArtifactWriteRequest): Promise<ArtifactCloudOperation<ArtifactListItem>> {
    return { status: 'unconfigured', message: 'Cloud sharing is unavailable on this host.' }
  }
  async unshare(
    _request: ArtifactCloudOptions & { sourceKey: string }
  ): Promise<ArtifactCloudOperation<void>> {
    return { status: 'unconfigured', message: 'Cloud sharing is unavailable on this host.' }
  }
  async delete(_id: string, _options: ArtifactCloudOptions): Promise<ArtifactCloudOperation<void>> {
    return { status: 'unconfigured', message: 'Cloud sharing is unavailable on this host.' }
  }
}
