import type { ArtifactWriteRequest } from '../../shared/artifacts/artifacts'

export type ArtifactWriteBody = {
  content: string
  contentType: ArtifactWriteRequest['contentType']
  fileName: string
  title?: string
}
