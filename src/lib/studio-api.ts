const JOB_STATUSES = ['uploading', 'queued', 'processing', 'succeeded', 'failed'] as const
export type StudioJobStatus = typeof JOB_STATUSES[number]

export const STUDIO_TURNSTILE_ACTION = 'studio_create'
