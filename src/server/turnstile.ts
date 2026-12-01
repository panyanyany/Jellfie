import { readStudioJson, StudioResponseTooLarge, type StudioDiagnostics } from './studio-diagnostics'
import { ApiError, cleanSecret } from './util'

/** 启动入口只提供验证码实际读取的配置。 */
export interface TurnstileConfiguration {
  TURNSTILE_SITE_KEY?: string
  TURNSTILE_SECRET_KEY?: string
}

const siteverifyCodes = new Set([
  'missing-input-secret', 'invalid-input-secret', 'missing-input-response', 'invalid-input-response',
  'bad-request', 'timeout-or-duplicate', 'internal-error',
])

const SITEVERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify'

export function turnstileSiteKey(env: TurnstileConfiguration) {
  return env.TURNSTILE_SITE_KEY?.trim() || null
}

/** 只有站点公钥与校验私钥同时存在时，Turnstile 才可用于实际验票。 */
export function turnstileConfigured(env: TurnstileConfiguration) {
  return Boolean(turnstileSiteKey(env) && cleanSecret(env.TURNSTILE_SECRET_KEY))
}

/** 独立公开部署与 Workers 的启动检查识别同一组官方测试密钥。 */
export function studioTurnstileUsesTestKeys(env: TurnstileConfiguration) {
  const site = turnstileSiteKey(env) ?? ''
  const secret = cleanSecret(env.TURNSTILE_SECRET_KEY) ?? ''
  return /^[123]x00000000000000000000(?:AA|AB|BB|FF)$/i.test(site)
    || /^[123]x0000000000000000000000000000000AA$/i.test(secret)
}

// 旧表单保留可选验证；创作入口另外要求用途及主机匹配。
export async function verifyTurnstile(env: TurnstileConfiguration, token: unknown, remoteIp: string | undefined, fetcher: typeof fetch = fetch) {
  if (!turnstileSiteKey(env)) return
  await verifyToken(env, token, remoteIp, fetcher)
}

/** 强制验证创作凭据，配置不完整时拒绝创建任务。 */
export async function verifyStudioTurnstile(
  env: TurnstileConfiguration, token: unknown, remoteIp: string | undefined, hostname: string, fetcher: typeof fetch = fetch, diagnostics?: StudioDiagnostics,
) {
  if (!turnstileSiteKey(env)) throw new ApiError(503, 'captcha_not_configured')
  await verifyToken(env, token, remoteIp, fetcher, { action: 'studio_create', hostname }, diagnostics)
}

/** 共享 Siteverify 请求及错误处理，旧表单不必提供创作用途。 */
async function verifyToken(
  env: TurnstileConfiguration, token: unknown, remoteIp: string | undefined, fetcher: typeof fetch,
  expected?: { action: string; hostname: string }, diagnostics?: StudioDiagnostics,
) {
  const secret = cleanSecret(env.TURNSTILE_SECRET_KEY)
  if (!secret) throw new ApiError(503, 'captcha_not_configured', 'TURNSTILE_SITE_KEY is set but TURNSTILE_SECRET_KEY is missing')
  if (typeof token !== 'string' || !token || token.length > 2048) throw new ApiError(400, 'captcha_required')

  const body = new FormData()
  body.append('secret', secret)
  body.append('response', token)
  if (remoteIp) body.append('remoteip', remoteIp)
  const observation = diagnostics?.begin('turnstile', 1, { url: SITEVERIFY_URL })
  let response: Response | undefined
  let data: { success?: boolean; 'error-codes'?: unknown; action?: string; hostname?: string }
  try {
    response = await fetcher(SITEVERIFY_URL, { method: 'POST', body })
    observation?.received(response)
    if (!response.ok) throw new Error(`siteverify HTTP ${response.status}`)
    data = (observation ? await readStudioJson(response, 16 * 1024) : await response.json()) as typeof data
    if (expected && typeof data?.success !== 'boolean') throw new Error('Invalid Siteverify response')
  } catch (error) {
    if (observation) {
      observation.finish(!response ? 'transport_error' : !response.ok ? 'http_error'
        : error instanceof StudioResponseTooLarge ? 'response_too_large'
        : error instanceof SyntaxError ? 'invalid_json' : 'invalid_result')
      if (response && !response.ok) void response.body?.cancel().catch(() => undefined)
    } else console.error('turnstile siteverify failed', error)
    throw new ApiError(503, 'captcha_unavailable')
  }

  /** 创作日志仅保留已知错误码。验证结果继续由原有站点和用途校验决定。 */
  function rejectToken(): never {
    if (observation) {
      const codes: unknown = data['error-codes']
      const verificationCodes = Array.isArray(codes)
        ? [...new Set(codes.filter(value => typeof value === 'string' && siteverifyCodes.has(value)))]
        : []
      observation.finish('verification_failed', { verificationCodes })
    } else console.warn('turnstile rejected', data['error-codes'])
    throw new ApiError(400, 'captcha_failed')
  }

  if (!data.success) rejectToken()
  // Cloudflare 官方 Always-Pass 测试密钥的 siteverify 固定返回 hostname=example.com、空 action；
  // 仅对该测试密钥放行元数据比对，真实密钥仍严格校验 action 与 hostname（生产环境由 config-health 禁止测试密钥）。
  const isDummyTestKey = secret === '1x0000000000000000000000000000000AA' && data.hostname === 'example.com'
  if (expected && !isDummyTestKey && (data.action !== expected.action || data.hostname !== expected.hostname)) {
    rejectToken()
  }
  observation?.finish('ok')
}
