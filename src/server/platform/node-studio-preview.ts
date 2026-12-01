import { withStudioRequest } from '../studio-diagnostics'
import { Hono } from 'hono'
import { downloadStudioPublicImage } from '../../runtime/studio-public-image'
import { moderateStudioImage, resolveStudioModerationConfig, type StudioModerationEnv } from '../studio-image-moderation'
import { generateStudioPreview, readStudioPreviewSubmission, studioPreviewImageKind, studioPreviewSubject, studioRelaysFromEnvironment } from '../studio-image-relay'
import { turnstileConfigured, turnstileSiteKey, verifyStudioTurnstile, type TurnstileConfiguration } from '../turnstile'
import { ApiError } from '../util'

type StudioNodeEnv = Record<string, string | undefined> & StudioModerationEnv & TurnstileConfiguration

/** Node 创作只挂载即时预览。宿主提供来源校验和 HTTP 错误边界。 */
export function createNodeStudioPreview(env: StudioNodeEnv, origin: string, {
  clientIp,
  assetsReady = true,
}: { clientIp?: (request: Request) => string | undefined; assetsReady?: boolean } = {}) {
  const hostname = new URL(origin).hostname
  const relays = studioRelaysFromEnvironment(env)
  const siteKey = turnstileSiteKey(env)
  const available = assetsReady && relays.length > 0 && turnstileConfigured(env) && Boolean(resolveStudioModerationConfig(env))
  const routes = new Hono()

  routes.use('/api/portrait-preview', async (c, next) => {
    c.header('Cache-Control', 'no-store')
    await next()
  })
  routes.get('/api/portrait-preview', c => c.json({ available, sample: false, turnstileSiteKey: siteKey }))
  routes.post('/api/portrait-preview', c => withStudioRequest(c, async diagnostics => {
    const kind = studioPreviewImageKind(c.req.query('kind'))
    const subject = studioPreviewSubject(c.req.query('subject'))
    if (!available) throw new ApiError(503, 'studio_unavailable')
    const { file, turnstileToken } = await readStudioPreviewSubmission(c.req.raw)
    // 验证与审核都通过后才允许付费生图。
    await verifyStudioTurnstile(env, turnstileToken, clientIp?.(c.req.raw), hostname, undefined, diagnostics)
    await moderateStudioImage(file, env, c.req.raw.signal, undefined, undefined, diagnostics)
    const image = await generateStudioPreview(file, relays, c.req.raw.signal, undefined, kind, subject, downloadStudioPublicImage, diagnostics)
    return new Response(image, { headers: { 'Content-Type': image.type, 'Cache-Control': 'no-store' } })
  }))
  return routes
}
