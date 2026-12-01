import { readStudioJson, withStudioRequest } from '../studio-diagnostics'
import { Hono } from 'hono'
import { isStudioPortraitId, studioPortraitIdHeader } from '../../shared/studio-portrait-id'
import { downloadStudioPublicImage } from '../../runtime/studio-public-image'
import { moderateStudioImage, resolveStudioModerationConfig, type StudioModerationEnv } from '../studio-image-moderation'
import { generateStudioPreview, readStudioPreviewSubmission, studioPreviewImageKind, studioPreviewSubject, studioRelaysFromEnvironment } from '../studio-image-relay'
import { turnstileConfigured, turnstileSiteKey, verifyStudioTurnstile, type TurnstileConfiguration } from '../turnstile'
import { ApiError } from '../util'
import { createNodeStudioPortraitStore, type StudioPortraitStore } from './studio-portrait-store'

type StudioNodeEnv = Record<string, string | undefined> & StudioModerationEnv & TurnstileConfiguration
const retryableGridErrors = new Set(['studio_generation_rejected', 'studio_generation_image_too_large', 'studio_unavailable'])

/** 四格只接收一个短 JSON 对象，不接受文件、主体或查询参数中的头像 ID。 */
async function readPortraitId(request: Request) {
  const contentType = request.headers.get('Content-Type')?.split(';', 1)[0].trim().toLowerCase()
  if (contentType !== 'application/json') throw new ApiError(400, 'studio_portrait_expired')
  const body = await readStudioJson(new Response(request.body), 128).catch(() => null)
  if (typeof body !== 'object' || !body || Array.isArray(body) ||
    Object.keys(body).length !== 1 || !('portraitId' in body) || !isStudioPortraitId(body.portraitId)) {
    throw new ApiError(400, 'studio_portrait_expired')
  }
  return body.portraitId
}

/** Node 创作只挂载即时预览。宿主提供来源校验和 HTTP 错误边界。 */
export function createNodeStudioPreview(env: StudioNodeEnv, origin: string, {
  clientIp,
  assetsReady = true,
  portraits = createNodeStudioPortraitStore(env, origin),
}: { clientIp?: (request: Request) => string | undefined; assetsReady?: boolean; portraits?: StudioPortraitStore } = {}) {
  const hostname = new URL(origin).hostname
  const relays = studioRelaysFromEnvironment(env)
  const siteKey = turnstileSiteKey(env)
  const available = assetsReady && relays.length > 0 && turnstileConfigured(env) && Boolean(resolveStudioModerationConfig(env))
  const routes = new Hono()

  routes.use('/api/portrait-preview', async (c, next) => {
    c.header('Cache-Control', 'no-store')
    await next()
  })
  routes.get('/api/portrait-preview', c => withStudioRequest(c, async () => {
    if (available) await portraits.checkAvailable()
    return c.json({ available, sample: false, turnstileSiteKey: siteKey, portraitHandoff: true })
  }))
  routes.post('/api/portrait-preview', c => withStudioRequest(c, async diagnostics => {
    const kind = studioPreviewImageKind(c.req.query('kind'))
    if (!available) throw new ApiError(503, 'studio_unavailable')
    const signal = c.req.raw.signal
    if (kind === 'grid') {
      const id = await readPortraitId(c.req.raw)
      const claim = await portraits.claim(id)
      if (claim.status === 'missing') throw new ApiError(404, 'studio_portrait_expired')
      if (claim.status === 'used') throw new ApiError(409, 'studio_portrait_used')
      const type = claim.image.type
      const extension = type === 'image/jpeg' ? 'jpg' : type.split('/')[1]
      const file = new File([claim.image], `portrait.${extension}`, { type })
      let submitting = false
      try {
        await moderateStudioImage(file, env, signal, undefined, undefined, diagnostics)
        signal.throwIfAborted()
        submitting = true
        const image = await generateStudioPreview(file, relays, signal, undefined, kind, claim.subject, downloadStudioPublicImage, diagnostics)
        return new Response(image, { headers: { 'Content-Type': image.type, 'Cache-Control': 'no-store' } })
      } catch (error) {
        // 仅在尚未提交或上游明确失败时释放。受理不明、请求断开或重启时保留认领。
        if (!submitting || (error instanceof ApiError && retryableGridErrors.has(error.code))) {
          try { await portraits.release(id, claim.claimId) }
          catch { diagnostics.portraitReleaseFailed() }
        }
        throw error
      }
    }

    const subject = studioPreviewSubject(c.req.query('subject'))
    const { file, turnstileToken } = await readStudioPreviewSubmission(c.req.raw)
    // 验证与审核都通过后才允许付费生图。
    await verifyStudioTurnstile(env, turnstileToken, clientIp?.(c.req.raw), hostname, undefined, diagnostics)
    await portraits.checkWritable()
    await moderateStudioImage(file, env, signal, undefined, undefined, diagnostics)
    const image = await generateStudioPreview(file, relays, signal, undefined, kind, subject, downloadStudioPublicImage, diagnostics)
    const id = await portraits.save(image, subject)
    c.header('Access-Control-Expose-Headers', studioPortraitIdHeader, { append: true })
    return new Response(image, { headers: { 'Content-Type': image.type, 'Cache-Control': 'no-store', [studioPortraitIdHeader]: id } })
  }))
  return routes
}
