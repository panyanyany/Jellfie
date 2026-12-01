import type { Context } from 'hono'
import { ApiError } from './util'

export const studioRequestIdHeader = 'X-Request-ID'

type Stage = 'moderation' | 'generation' | 'generation_query' | 'generation_result' | 'turnstile'
type Outcome = 'ok' | 'blocked' | 'cancelled' | 'http_error' | 'provider_error' | 'timeout'
  | 'transport_error' | 'invalid_json' | 'request_too_large' | 'response_too_large' | 'invalid_result' | 'result_unavailable' | 'verification_failed'

const providerCodes = new Set([
  'invalid_request_error', 'unsupported_parameter', 'unsupported_value', 'invalid_parameter',
  'model_not_found', 'model_not_supported', 'invalid_model', 'invalid_image', 'invalid_image_url',
  'invalid_api_key', 'authentication_error', 'permission_denied', 'rate_limit_exceeded',
  'insufficient_quota', 'content_policy_violation', 'server_error', 'upstream_error',
])

export type StudioImageDownloadTrace = {
  host?: string
  url?: string
  phase?: 'url' | 'dns' | 'address_check' | 'connect_or_headers' | 'body' | 'size_limit' | 'complete'
  status?: number
  code?: string
  bytes?: number
}
const providerParams = new Set([
  'model', 'image', 'image_url', 'input', 'messages', 'temperature', 'max_tokens', 'reasoning',
  'include_reasoning', 'response_format', 'output_format', 'quality', 'size', 'n',
])

function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined
}

/** 截取诊断所需的响应原文开头。先遮盖敏感值，以免在截断处留下凭据片段。 */
function safeErrorExcerpt(text: string, secret?: string) {
  const prefix = text.slice(0, 2_048)
  const redacted = (secret ? prefix.replaceAll(secret, '[REDACTED]') : prefix)
    .replace(/\b(?:Bearer|Basic)\s+(?:\[REDACTED\]|[\w.+/=-]+)/gi, '[REDACTED]')
    .replace(/("?(?:api[-_]?key|authorization|password|secret|access[-_]?token|token|x-api-key|b64_json|prompt)"?\s*[:=]\s*)(?:"(?:\\.|[^"\\])*"?|'[^']*'?|[^,\s}<]+)/gi, '$1[REDACTED]')
    .replace(/\b(?:sk[-_]|gh[pousr]_|github_pat_)[\w-]+/gi, '[REDACTED]')
    .replace(/data:[^\s"',<>]+/gi, '[REDACTED]')
    .replace(/(https?:\/\/[^\s"'<>?#]+)[?#][^\s"'<>]*/gi, '$1?[REDACTED]')
    .replace(/[A-Za-z0-9+/_=-]{48,}/g, '[REDACTED]')
  return Array.from(redacted.slice(0, 400)).slice(0, 200).join('')
}

/** 结构字段单独提取，只认可已知枚举和字段路径。 */
function providerFields(body: unknown) {
  const root = record(body)
  const nested = record(root?.error) ?? record(root?.detail)
  const error = nested ?? (root && ('code' in root || 'type' in root || 'message' in root) ? root : undefined)
  const code = [error?.code, error?.type].find(value =>
    (typeof value === 'string' && providerCodes.has(value)) || (typeof value === 'number' && Number.isInteger(value) && value >= 400 && value <= 599))
  const rawParam = typeof error?.param === 'string' ? error.param : ''
  const field = /^[a-z_]+(?=(?:\[\d{1,4}\]|\.(?:content|image_url|url|type))*$)/.exec(rawParam)?.[0]
  const param = field && providerParams.has(field) ? field : undefined
  return {
    error_shape: error ? (error === root ? 'flat' : 'error_object') : body != null ? 'unrecognized' : 'empty_or_non_json',
    ...(code ? { provider_code: code } : {}),
    ...(param ? { provider_param: param } : {}),
  }
}

function responseType(response: Response) {
  const mime = response.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase()
  if (mime === 'application/json' || mime?.endsWith('+json')) return 'json'
  if (mime === 'text/html') return 'html'
  if (mime === 'text/plain') return 'text'
  return mime ? 'other' : 'missing'
}

function upstreamRequestId(response: Response) {
  return ['x-request-id', 'request-id', 'x-openai-request-id'].map(name => response.headers.get(name))
    .find(id => id && /^(?:(?:req[_-]|request[_-]|gen-)[a-z0-9_-]{1,80}|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/i.test(id))
    ?? undefined
}

/** 共享调用观测边界。适配器报告结果，调用方保留重试与业务决策。 */
export function createStudioDiagnostics(requestId: string = crypto.randomUUID()) {
  return {
    /** 认领清理失败单独关联请求，不记录 UUID 或 Redis 错误正文。 */
    portraitReleaseFailed() {
      console.warn(JSON.stringify({ event: 'studio.portrait.release_failed', request_id: requestId }))
    },
    begin(stage: Stage, attempt: number, endpoint?: { url: string; model?: string; relay?: number; secret?: string }) {
      const start = performance.now()
      let response: Response | undefined
      let excerpt: string | undefined
      return {
        received(value: Response) { response = value },
        bodyText(text: string) {
          if (response?.status === 400 || (stage === 'moderation' && response?.ok)) {
            excerpt = safeErrorExcerpt(text, endpoint?.secret)
          }
        },
        finish(outcome: Outcome, details?: { body?: unknown; moderation?: { category: string; intensity: number }; verificationCodes?: readonly string[]; download?: StudioImageDownloadTrace; invalidReason?: string }) {
          const model = endpoint?.model
          const safeModel = model && /^[\w./:-]{1,128}$/.test(model) && !/^(?:sk|key|token|bearer)[_-]/i.test(model)
            ? model : undefined
          const event = {
            event: 'studio.upstream.attempt',
            request_id: requestId,
            stage,
            attempt,
            outcome,
            duration_ms: Math.round(performance.now() - start),
            ...(endpoint ? { 'server.address': new URL(endpoint.url).hostname, model: safeModel, relay: endpoint.relay } : {}),
            ...(response ? { 'http.response.status_code': response.status, response_type: responseType(response), upstream_request_id: upstreamRequestId(response) } : {}),
            ...(response && (outcome === 'invalid_json' || details && 'body' in details) ? providerFields(details?.body) : {}),
            ...(excerpt && (response?.status === 400 || outcome === 'invalid_result' || outcome === 'invalid_json')
              ? { provider_body_excerpt: excerpt } : {}),
            ...(details?.invalidReason ? { invalid_reason: details.invalidReason } : {}),
            ...(details?.verificationCodes?.length ? { verification_codes: details.verificationCodes } : {}),
            ...(details?.moderation ? { category: details.moderation.category, intensity: details.moderation.intensity } : {}),
            ...(details?.download ? {
              download_host: details.download.host,
              download_url: details.download.url,
              download_phase: details.download.phase,
              download_http_status: details.download.status,
              download_error_code: details.download.code,
              download_bytes: details.download.bytes,
            } : {}),
          }
          const line = JSON.stringify(event)
          if (outcome === 'ok' || outcome === 'blocked' || outcome === 'cancelled' || outcome === 'verification_failed') console.info(line)
          else console.warn(line)
        },
      }
    },
  }
}

export type StudioDiagnostics = ReturnType<typeof createStudioDiagnostics>

/** 签发请求 ID。失败出口留一条可关联的结果，继续使用现有 HTTP 错误处理。 */
export async function withStudioRequest(context: Context, run: (diagnostics: StudioDiagnostics) => Promise<Response>) {
  const requestId = crypto.randomUUID()
  context.header(studioRequestIdHeader, requestId)
  context.header('Access-Control-Expose-Headers', studioRequestIdHeader, { append: true })
  const start = performance.now()
  try {
    return await run(createStudioDiagnostics(requestId))
  } catch (error) {
    if (!context.req.raw.signal.aborted) {
      const status = error instanceof ApiError ? error.status : 500
      const code = error instanceof ApiError ? error.code : 'internal_error'
      const line = JSON.stringify({
        event: 'studio.request.failed', request_id: requestId, code,
        'http.response.status_code': status, duration_ms: Math.round(performance.now() - start),
      })
      if (status >= 500) console.warn(line)
      else console.info(line)
    }
    throw error
  }
}

/** 把响应超限与 JSON 格式错误分开，便于排查上游协议。 */
export class StudioResponseTooLarge extends Error {}

/** 有界读取上游 JSON。调用方可为仅用于诊断的读取再设置更短的等待时间。 */
export async function readStudioJson(response: Response, maxBytes: number, waitMs?: number, onBodyText?: (text: string) => void): Promise<unknown> {
  const reader = response.body?.getReader()
  if (!reader) return null
  let timedOut = false
  const cancel = () => { void reader.cancel().catch(() => undefined) }
  const timer = waitMs === undefined ? undefined : setTimeout(() => {
    timedOut = true
    cancel()
  }, waitMs)
  try {
    let size = 0
    let text = ''
    const decoder = new TextDecoder()
    for (;;) {
      const { done, value } = await reader.read()
      if (timedOut) {
        onBodyText?.(text)
        throw new DOMException('Upstream response body timed out', 'TimeoutError')
      }
      if (done) {
        text += decoder.decode()
        onBodyText?.(text)
        return text ? JSON.parse(text) as unknown : null
      }
      size += value.byteLength
      if (size > maxBytes) {
        onBodyText?.(text + decoder.decode(value.subarray(0, 2_048)))
        cancel()
        throw new StudioResponseTooLarge()
      }
      text += decoder.decode(value, { stream: true })
    }
  } finally {
    clearTimeout(timer)
    reader.releaseLock()
  }
}
