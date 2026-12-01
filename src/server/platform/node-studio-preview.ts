import { Hono } from 'hono'
import { readStudioJson, studioRequestIdHeader, withStudioRequest } from '../studio-diagnostics'
import { isStudioPortraitId, studioPortraitIdHeader } from '../../shared/studio-portrait-id'
import { resolveStudioModerationConfig, type StudioModerationEnv } from '../studio-image-moderation'
import { readStudioPreviewSubmission, studioPreviewImageKind, studioPreviewSubject, studioRelaysFromEnvironment } from '../studio-image-relay'
import { turnstileConfigured, turnstileSiteKey, verifyStudioTurnstile, type TurnstileConfiguration } from '../turnstile'
import { ApiError } from '../util'
import { createNodeStudioRedis, createStudioPortraitStore, type StudioPortraitStore } from './studio-portrait-store'
import { createStudioTaskRunner } from './studio-task-runner'
import { createStudioTaskStore, type StudioTaskStore } from './studio-task-store'

type StudioNodeEnv = Record<string, string | undefined> & StudioModerationEnv & TurnstileConfiguration
const siteverifyBudgetMs = 8_000

/** 状态和结果的凭证只接受短 POST JSON 正文。 */
async function readId(request: Request, field: 'portraitId' | 'taskId') {
  const error = field === 'taskId' ? 'studio_task_expired' : 'studio_portrait_expired'
  const contentType = request.headers.get('Content-Type')?.split(';', 1)[0].trim().toLowerCase()
  if (contentType !== 'application/json') throw new ApiError(400, error)
  const body = await readStudioJson(new Response(request.body), 128).catch(() => null)
  if (typeof body !== 'object' || !body || Array.isArray(body) ||
    Object.keys(body).length !== 1 || !(field in body) || !isStudioPortraitId((body as Record<string, unknown>)[field])) {
    throw new ApiError(400, error)
  }
  return (body as Record<string, string>)[field]
}

/** Node 创作快速接受排队，所有轮询操作沿用同一个反向代理入口。 */
export function createNodeStudioPreview(env: StudioNodeEnv, origin: string, {
  clientIp,
  assetsReady = true,
  redis = createNodeStudioRedis(env),
  portraits = createStudioPortraitStore(redis, origin),
  tasks = createStudioTaskStore(redis, origin),
  runQueue = true,
}: {
  clientIp?: (request: Request) => string | undefined
  assetsReady?: boolean
  redis?: ReturnType<typeof createNodeStudioRedis>
  portraits?: StudioPortraitStore
  tasks?: StudioTaskStore
  runQueue?: boolean
} = {}) {
  const hostname = new URL(origin).hostname
  const relays = studioRelaysFromEnvironment(env)
  const siteKey = turnstileSiteKey(env)
  const available = assetsReady && relays.length > 0 && turnstileConfigured(env) && Boolean(resolveStudioModerationConfig(env))
  const routes = new Hono()
  const runner = available && runQueue ? createStudioTaskRunner(tasks, portraits, env, relays) : null
  runner?.wake()

  routes.use('/api/portrait-preview', async (c, next) => {
    c.header('Cache-Control', 'no-store')
    await next()
  })
  routes.get('/api/portrait-preview', c => withStudioRequest(c, async () => {
    const submissionEpoch = available ? await tasks.epoch() : undefined
    return c.json({ available, sample: false, turnstileSiteKey: siteKey, portraitHandoff: true, asyncTasks: true, submissionEpoch })
  }))

  routes.post('/api/portrait-preview', c => withStudioRequest(c, async diagnostics => {
    const action = c.req.query('action')
    if (action === 'status' || action === 'result') {
      const taskId = await readId(c.req.raw, 'taskId')
      if (action === 'status') {
        const status = await tasks.status(taskId)
        if (!status) throw new ApiError(404, 'studio_task_expired')
        return c.json(status)
      }
      const result = await tasks.result(taskId)
      if (!result) throw new ApiError(404, 'studio_task_expired')
      if (result.status !== 'succeeded' || !('image' in result)) throw new ApiError(409, 'studio_task_pending')
      if (result.portraitId) c.header('Access-Control-Expose-Headers', studioPortraitIdHeader, { append: true })
      const headers = new Headers({ 'Content-Type': result.image.type, 'Cache-Control': 'no-store' })
      if (result.portraitId) headers.set(studioPortraitIdHeader, result.portraitId)
      return new Response(result.image, { headers })
    }
    if (action !== undefined) throw new ApiError(400, 'studio_invalid_image_kind')
    const kind = studioPreviewImageKind(c.req.query('kind'))
    if (!available) throw new ApiError(503, 'studio_unavailable')
    const key = c.req.header('Idempotency-Key')
    const epoch = c.req.header('X-Studio-Epoch')
    if (!isStudioPortraitId(key) || !epoch || !/^[a-f0-9]{40}$/.test(epoch)) throw new ApiError(400, 'studio_task_invalid_submission')
    const requestId = c.res.headers.get(studioRequestIdHeader)!
    const existing = await tasks.find(key, epoch, kind)

    function accepted(admission: Awaited<ReturnType<typeof tasks.enqueue>>) {
      if (admission.status === 'accepted') {
        runner?.wake()
        return c.json({ taskId: admission.taskId }, 202)
      }
      if (admission.status === 'stale') throw new ApiError(409, 'studio_task_expired')
      if (admission.status === 'full') throw new ApiError(429, 'studio_task_queue_full')
      if (admission.status === 'missing') throw new ApiError(404, 'studio_portrait_expired')
      if (admission.status === 'used') throw new ApiError(409, 'studio_portrait_used')
      throw new ApiError(409, 'studio_task_idempotency_conflict')
    }

    if (existing) return accepted(existing)
    const common = { key, epoch, requestId }
    const signal = c.req.raw.signal
    if (kind === 'grid') {
      const portraitId = await readId(c.req.raw, 'portraitId')
      signal.throwIfAborted()
      return accepted(await tasks.enqueue({ ...common, kind, portraitId }))
    }
    const subject = studioPreviewSubject(c.req.query('subject'))
    const { file, turnstileToken } = await readStudioPreviewSubmission(c.req.raw)
    signal.throwIfAborted()
    // 入队前只做限时验证。确认写入后，任务继续执行且不依赖这条 HTTP 请求。
    const verificationDeadline = AbortSignal.any([signal, AbortSignal.timeout(siteverifyBudgetMs)])
    const verify: typeof fetch = (url, init) => fetch(url, { ...init, signal: verificationDeadline })
    await verifyStudioTurnstile(env, turnstileToken, clientIp?.(c.req.raw), hostname, verify, diagnostics)
    signal.throwIfAborted()
    await portraits.checkWritable()
    const image = Buffer.from(await file.arrayBuffer())
    signal.throwIfAborted()
    const admission = await tasks.enqueue({ ...common, kind, subject, image, mime: file.type })
    return accepted(admission)
  }))
  return routes
}
