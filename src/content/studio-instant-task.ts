import { isStudioPortraitId, studioPortraitIdHeader } from '#/shared/studio-portrait-id'

export type StudioTaskActivity = 'queued' | 'moderating' | 'generating' | 'reconnecting'
type StudioTaskAction = 'status' | 'result'
type TaskRequest = (action: StudioTaskAction, request: RequestInit) => Promise<Response>

const pollIntervalMs = 2_000
const pollRequestTimeoutMs = 15_000
const maxConsecutiveFailures = 5

/** 代理可能在提交已转发后才返回这些错误，重试必须沿用原编号。 */
export function isStudioSubmissionUncertain(status: number) {
  return status === 408 || status === 499 || status >= 500
}

/** 补发自身被拒绝，无法证明先前响应丢失的提交未入队。 */
export function keepStudioSubmissionAfterRejection(replayed: boolean, code: unknown) {
  return replayed && code !== 'studio_task_expired' && code !== 'studio_task_idempotency_conflict'
}

/** 代理可能以 200 返回非图像。只有收到可用结果后，调用方才能丢弃任务编号。 */
export async function readStudioResultImage(response: Response, types: readonly string[], requirePortraitId: boolean) {
  const image = await response.blob()
  const id = response.headers.get(studioPortraitIdHeader)
  const portraitId = isStudioPortraitId(id) ? id : undefined
  if (!image.size || !types.includes(image.type) || (requirePortraitId && !portraitId)) return null
  return { image, portraitId }
}

/** 后台任务编号和头部编号均为不透明 UUID，不能从错误响应推导。 */
export async function readStudioTaskId(response: Response) {
  const body: unknown = await response.json()
  if (!body || typeof body !== 'object' || !('taskId' in body) || !isStudioPortraitId(body.taskId)) {
    throw new Error('Invalid Studio task reply')
  }
  return body.taskId
}

/** 离开页面时及时撤销等待和正在执行的短请求。 */
function waitForNextPoll(signal: AbortSignal) {
  signal.throwIfAborted()
  return new Promise<void>((resolve, reject) => {
    const cancel = () => {
      clearTimeout(timer)
      reject(signal.reason)
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', cancel)
      resolve()
    }, pollIntervalMs)
    signal.addEventListener('abort', cancel, { once: true })
  })
}

/** 仅重试状态与取图请求；本流程没有访问生图提交接口的能力。 */
export async function waitForStudioTask(
  taskId: string,
  signal: AbortSignal,
  send: TaskRequest,
  showActivity: (activity: StudioTaskActivity) => void,
) {
  let action: StudioTaskAction = 'status'
  let failures = 0
  async function waitAfterFailure() {
    if (++failures >= maxConsecutiveFailures) throw new Error('Studio task temporarily unreachable')
    showActivity('reconnecting')
    await waitForNextPoll(signal)
  }

  for (;;) {
    signal.throwIfAborted()
    let response: Response
    try {
      response = await send(action, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ taskId }),
        signal: AbortSignal.any([signal, AbortSignal.timeout(pollRequestTimeoutMs)]),
      })
    } catch {
      signal.throwIfAborted()
      await waitAfterFailure()
      continue
    }
    if (isStudioSubmissionUncertain(response.status) || response.status === 429) {
      void response.body?.cancel().catch(() => {})
      await waitAfterFailure()
      continue
    }
    if (!response.ok || action === 'result') return response
    const state: unknown = await response.json()
    if (!state || typeof state !== 'object' || !('status' in state)) throw new Error('Invalid Studio task status')
    if (state.status === 'failed') {
      const headers = new Headers()
      if ('requestId' in state && isStudioPortraitId(state.requestId)) headers.set('X-Request-ID', state.requestId)
      const error = 'error' in state && typeof state.error === 'string' ? state.error : null
      return Response.json({ error }, { status: 422, headers })
    }
    failures = 0
    if (state.status === 'succeeded') {
      action = 'result'
      continue
    }
    if (state.status !== 'queued' && state.status !== 'moderating' && state.status !== 'generating') {
      throw new Error('Invalid Studio task status')
    }
    showActivity(state.status)
    await waitForNextPoll(signal)
  }
}
