export class LoomCloudRequestError extends Error {
  // Preserve the server error discriminator so callers can distinguish business 4xx outcomes.
  constructor(
    public readonly statusCode: number,
    public readonly errorCode?: string
  ) {
    super(`loom_cloud_request_failed_${statusCode}`)
    this.name = 'LoomCloudRequestError'
  }
}
