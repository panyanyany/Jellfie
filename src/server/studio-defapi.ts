import { readStudioJson, StudioResponseTooLarge, type StudioDiagnostics } from './studio-diagnostics'
import { ApiError, base64Encode } from './util'

export const defApiModel = 'openai/gpt-image-2'
export const defApiOrigin = 'https://api.defapi.org'
export const defApiSubmit = `${defApiOrigin}/api/gpt-image/gen`
export const defApiRequestTooLarge = Symbol('DefAPI request too large')
const maxRequestBytes = 10 * 1024 * 1024

/** 查询和提交使用相同的响应读取错误分类。 */
function requestOutcome(signal: AbortSignal, error?: unknown) {
  if (signal.aborted) return signal.reason?.name === 'TimeoutError' ? 'timeout' : 'cancelled'
  if (error instanceof SyntaxError) return 'invalid_json'
  if (error instanceof StudioResponseTooLarge) return 'response_too_large'
  return 'transport_error'
}

/** 取消请求时立即结束轮询等待。 */
async function waitForPoll(signal: AbortSignal) {
  signal.throwIfAborted()
  return new Promise<void>((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer)
      reject(signal.reason)
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort)
      resolve()
    }, 2000)
    signal.addEventListener('abort', onAbort, { once: true })
  })
}

/** 只提交一次。已受理或受理不明的任务不会改用其他中转。 */
export async function requestDefApiImage(
  photo: File, prompt: string, kind: 'portrait' | 'grid', key: string,
  signal: AbortSignal, request: typeof fetch, diagnostics: StudioDiagnostics, relay: number,
): Promise<string | typeof defApiRequestTooLarge | null> {
  const headers = { Authorization: `Bearer ${key}`, Accept: 'application/json' }
  const submit = diagnostics.begin('generation', 1, { url: defApiSubmit, model: defApiModel, relay, secret: key })
  const uncertain = new ApiError(502, 'studio_generation_uncertain')
  const prefix = `data:${photo.type};base64,`
  const payload = {
    model: defApiModel, prompt, images: [prefix], size: '1024x1024',
    ...(kind === 'portrait' ? { quality: 'high' } : {}),
  }
  // Base64 字符均占一个 UTF-8 字节，且无需 JSON 转义。超限时无需读取整张照片。
  if (new TextEncoder().encode(JSON.stringify(payload)).byteLength + 4 * Math.ceil(photo.size / 3) > maxRequestBytes) {
    submit.finish('request_too_large')
    return defApiRequestTooLarge
  }
  let response: Response
  try {
    payload.images[0] = prefix + base64Encode(await photo.arrayBuffer())
    signal.throwIfAborted()
    response = await request(defApiSubmit, {
      method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, redirect: 'error', signal,
      body: JSON.stringify(payload),
    })
  } catch {
    submit.finish(requestOutcome(signal))
    throw uncertain
  }
  submit.received(response)
  if (!response.ok) {
    const fallback = [401, 403, 404, 413, 429].includes(response.status)
    if (fallback) {
      void response.body?.cancel().catch(() => undefined)
      submit.finish(response.status === 413 ? 'request_too_large' : 'http_error')
      return response.status === 413 ? defApiRequestTooLarge : null
    }
    const body = await readStudioJson(response, 16 * 1024, 500, submit.bodyText).catch(() => undefined)
    submit.finish('http_error', { body })
    throw response.status === 400 ? new ApiError(422, 'studio_generation_rejected') : uncertain
  }
  const submitted = await readStudioJson(response, 64 * 1024).catch(error => {
    submit.finish(requestOutcome(signal, error))
    throw uncertain
  }) as {
    code?: unknown; data?: { task_id?: unknown }
  } | null
  const task = submitted?.data?.task_id
  if (submitted?.code !== 0 || typeof task !== 'string' || !/^[\w-]{1,128}$/.test(task)) {
    submit.finish('invalid_result')
    throw uncertain
  }
  submit.finish('ok')

  const acceptedAt = performance.now()
  let taskSeen = false
  const url = new URL('/api/task/query', defApiOrigin)
  url.searchParams.set('task_id', task)
  const queryEndpoint = { url: defApiOrigin, model: defApiModel, relay, secret: key }
  for (let attempt = 1; ; attempt++) {
    if (attempt > 1) await waitForPoll(signal).catch(() => {
      diagnostics.begin('generation_query', attempt, queryEndpoint).finish(requestOutcome(signal))
      throw uncertain
    })
    const poll = diagnostics.begin('generation_query', attempt, queryEndpoint)
    let result: { code?: unknown; data?: { status?: unknown; result?: Array<{ image?: unknown }> } } | null
    try {
      signal.throwIfAborted()
      const queried = await request(url, { headers, signal, redirect: 'error' })
      poll.received(queried)
      if (!queried.ok) {
        // DefAPI 的任务异步入库。首次可见前只重查已受理的编号，不重新提交。
        if (queried.status === 404 && !taskSeen && performance.now() - acceptedAt < 30_000) {
          const body = await readStudioJson(queried, 16 * 1024, 500).catch(() => null) as { message?: unknown } | null
          poll.finish('http_error', { body })
          if (body?.message === 'task not found') continue
          throw uncertain
        }
        if (queried.status === 400) {
          const body = await readStudioJson(queried, 16 * 1024, 500, poll.bodyText).catch(() => undefined)
          poll.finish('http_error', { body })
        } else {
          void queried.body?.cancel().catch(() => undefined)
          poll.finish('http_error')
        }
        if (queried.status === 429 || queried.status >= 500) continue
        throw uncertain
      }
      result = await readStudioJson(queried, 64 * 1024) as typeof result
    } catch (error) {
      if (error !== uncertain) poll.finish(requestOutcome(signal, error))
      throw uncertain
    }
    const job = result?.code === 0 ? result.data : undefined
    if (job?.status === 'pending' || job?.status === 'in_progress') {
      taskSeen = true
      continue
    }
    if (job?.status === 'failed') {
      poll.finish('provider_error')
      throw new ApiError(502, 'studio_generation_rejected')
    }
    const imageUrl = Array.isArray(job?.result) ? job.result[0]?.image : undefined
    if (job?.status !== 'success' || typeof imageUrl !== 'string') {
      poll.finish('invalid_result')
      throw job?.status === 'success' ? new ApiError(502, kind === 'portrait' ? 'studio_invalid_portrait' : 'studio_invalid_grid') : uncertain
    }
    poll.finish('ok')
    return imageUrl
  }
}
