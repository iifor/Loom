import { getProfileUserDataPath } from '../loom-profiles/profile-storage-paths'
import type { LoomRuntimeService } from '../runtime/loom-runtime'
import type { PipelineService } from './pipeline-service'

const services = new WeakMap<LoomRuntimeService, Promise<PipelineService>>()

/** This host's pipelines, opened on first use. */
export function runtimePipelines(runtime: LoomRuntimeService): Promise<PipelineService> {
  let service = services.get(runtime)
  if (!service) {
    service = import('./pipeline-service').then(({ PipelineService }) => {
      const made = new PipelineService(runtime, getProfileUserDataPath())
      made.start()
      return made
    })
    service.catch(() => services.delete(runtime))
    services.set(runtime, service)
  }
  return service
}

export function startPipelinesSoon(runtime: LoomRuntimeService, isCurrent: () => boolean): void {
  setTimeout(() => {
    if (isCurrent()) {
      void runtimePipelines(runtime).catch((error: unknown) =>
        console.warn('[pipelines] could not start', error)
      )
    }
  }, 0).unref?.()
}
