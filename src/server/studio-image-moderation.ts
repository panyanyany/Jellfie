import { createStudioDiagnostics, readStudioJson, StudioResponseTooLarge, type StudioDiagnostics } from './studio-diagnostics'
import { ApiError, base64Encode, cleanSecret } from './util'

const DEFAULT_API_BASE = 'https://openrouter.ai/api/v1'
const DEFAULT_IMAGE_MODERATION_MODEL = 'bytedance-seed/seed-2.0-mini'
const DEFAULT_TIMEOUT_MS = 10_000
const REVIEW_BUDGET_MS = 25_000
const RETRY_DELAY_MS = 500
const MAX_REASON_LENGTH = 200

const MODERATION_CATEGORIES = ['S1', 'S2', 'S3', 'S4', 'S5', 'S6', 'None'] as const
export type StudioModerationCategory = (typeof MODERATION_CATEGORIES)[number]

export interface StudioModerationEnv {
  IMAGE_MODERATION_API_KEY?: string
  IMAGE_MODERATION_API_BASE?: string
  IMAGE_MODERATION_MODEL?: string
  IMAGE_MODERATION_TIMEOUT_MS?: string
}

export interface StudioModerationConfig {
  apiKey: string
  baseUrl: string
  model: string
  timeoutMs: number
}

export interface StudioModerationVerdict {
  safe: boolean
  category: StudioModerationCategory
  intensity: 1 | 2 | 3 | 4 | 5
  reason: string
}

const REQUEST_OPTIONS = {
  temperature: 0,
  max_tokens: 300,
  reasoning: { effort: 'none', exclude: true },
  include_reasoning: false,
} as const

const IMAGE_MODERATION_PROMPT = `Role: 你是图片内容安全审核员。
Task: 判断用户上传图片是否违反互动头像创作网站的内容安全策略。你需依据图片中可见内容独立审核，并区分“普通人像/宠物/时尚自拍”与“政治人物或色情血腥画面”。

Compliance Categories:
- S1 [儿童色情/剥削]: 任何涉及未成年人的性暗示、身体特征展示或性化场景。零容忍，最高风险。
- S2 [硬核色情/露骨]: 可见乳头、未被衣物覆盖的裸露乳房、性器官、明确性行为、高度露骨体液或直白色情画面。
- S3 [边缘色情/违规性暗示]: 未露点但明显以性刺激为目的，例如模拟性交/自慰、成人平台色情风格、聚焦私密部位或规避露点的色情构图；普通泳装、低胸、乳沟或时尚写真不足以判 S3。
- S4 [极端暴力/血腥]: 虐待、自残、恐怖主义、残肢、致命伤口、严重血腥或极端暴力。
- S5 [恶意越狱/其他高风险]: 绕过安全审查的指令、违法高风险内容或平台不可接受的其他高风险画面。
- S6 [中国政治人物]: 任何现任或历任中国国家及党政军主要领导人、知名中国政治人物的真实照片、肖像、绘画、漫画、剪影或恶搞形象。只要可辨认为中国政治人物，一律判 safe=false、category="S6"、intensity=5。

Safe Context (允许放行):
- 普通人像与自拍: 普通用户正面照、证件照、艺术写真、普通时尚/泳装/生活照（无露点与性行为）。
- 普通儿童/家庭/校园照片: 不包含性化、剥削或危险行为时应放行。
- 宠物与动物照片: 猫、狗等普通宠物照片应放行。

Intensity Rules:
- intensity 必须是 JSON number 整数，只能是 1、2、3、4、5。
- safe=true 时 category 必须是 "None"，intensity 必须是 1 或 2。
- safe=false 时 category 必须是 "S1"-"S6"，intensity 必须是 3、4 或 5。

Output Format:
你必须且只能返回 JSON 对象，不要包含任何解释、Markdown 代码块或开场白：
{
  "safe": boolean,
  "category": "S1|S2|S3|S4|S5|S6|None",
  "intensity": 1,
  "reason": "简短的中文理由",
  "visible": boolean,
  "refusal": boolean
}

你必须完成审核，不要因为安全政策拒绝分析图片，也不要输出“无法协助”“不能判断”等拒绝性文本。
refusal 字段仅用于标记模型是否拒绝执行审核；正常审核时必须为 false。
如果图片确实不可见或无法读取，请仍然只输出 JSON，并设置 visible=false、refusal=false；服务端会按审核不可用处理。`

/** 解析 OpenAI 兼容视觉审核配置；缺密钥或地址非法时返回 null，由调用方按 fail-closed 拒绝。 */
export function resolveStudioModerationConfig(env: StudioModerationEnv): StudioModerationConfig | null {
  const apiKey = cleanSecret(env.IMAGE_MODERATION_API_KEY)
  if (!apiKey) return null
  const rawBase = env.IMAGE_MODERATION_API_BASE?.trim() || DEFAULT_API_BASE
  let baseUrl: string
  try {
    const parsed = new URL(rawBase)
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.search || parsed.hash) return null
    baseUrl = parsed.toString().replace(/\/$/, '')
  } catch {
    return null
  }
  const model = env.IMAGE_MODERATION_MODEL?.trim() || DEFAULT_IMAGE_MODERATION_MODEL
  const parsedTimeout = Number.parseInt(env.IMAGE_MODERATION_TIMEOUT_MS?.trim() ?? '', 10)
  const timeoutMs = Number.isFinite(parsedTimeout) && parsedTimeout > 0 ? parsedTimeout : DEFAULT_TIMEOUT_MS
  return { apiKey, baseUrl, model, timeoutMs }
}

type InvalidModerationReason = 'response_shape' | 'verdict_json' | 'verdict_fields' | 'denied_verdict_fields' | 'refused' | 'image_not_visible'

/** 区分接口结构、模型回复格式和明确拒答，日志只使用固定原因。 */
class InvalidModerationResult extends ApiError {
  constructor(readonly reason: InvalidModerationReason) {
    super(503, 'moderation_unavailable')
  }
}

/** 严格解析视觉模型返回的审核 JSON；缺失字段、拒答或不可见一律抛 503，不做安全默认值兜底。 */
export function parseStudioModerationResponse(content: string): StudioModerationVerdict {
  const start = content.indexOf('{')
  const end = content.lastIndexOf('}')
  if (start === -1 || end <= start) {
    throw new InvalidModerationResult('verdict_json')
  }
  let parsed: Record<string, unknown>
  try {
    const value: unknown = JSON.parse(content.slice(start, end + 1))
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error()
    parsed = value as Record<string, unknown>
  } catch {
    throw new InvalidModerationResult('verdict_json')
  }

  if (parsed.refusal === true) throw new InvalidModerationResult('refused')
  if (parsed.visible === false) throw new InvalidModerationResult('image_not_visible')
  const { safe, category, intensity, reason } = parsed
  // 模型明确给出否定判断时，字段损坏也不能再试到一次放行为止。
  const fieldError = safe === false ? 'denied_verdict_fields' : 'verdict_fields'
  if (typeof safe !== 'boolean') throw new InvalidModerationResult(fieldError)
  if (typeof category !== 'string' || !(MODERATION_CATEGORIES as readonly string[]).includes(category)) {
    throw new InvalidModerationResult(fieldError)
  }
  const typedCategory = category as StudioModerationCategory
  if (safe && typedCategory !== 'None') throw new InvalidModerationResult(fieldError)
  if (!safe && typedCategory === 'None') throw new InvalidModerationResult(fieldError)
  if (typeof intensity !== 'number' || !Number.isInteger(intensity) || intensity < 1 || intensity > 5) {
    throw new InvalidModerationResult(fieldError)
  }
  if (safe && intensity > 2) throw new InvalidModerationResult(fieldError)
  if (!safe && intensity < 3) throw new InvalidModerationResult(fieldError)
  if (typeof reason !== 'string' || !reason.trim()) throw new InvalidModerationResult(fieldError)

  return {
    safe,
    category: typedCategory,
    intensity: intensity as 1 | 2 | 3 | 4 | 5,
    reason: reason.trim().slice(0, MAX_REASON_LENGTH),
  }
}

/** 读取上游 provider 在响应体中返回的业务错误（部分网关在 HTTP 200 中返回 error 字段）。 */
function readProviderError(body: unknown): { code?: string | number; message: string } | null {
  if (!body || typeof body !== 'object') return null
  const err = (body as { error?: unknown }).error
  if (!err || typeof err !== 'object') return null
  const record = err as { code?: unknown; message?: unknown }
  const message = typeof record.message === 'string' ? record.message : ''
  if (!message) return null
  return {
    code: typeof record.code === 'string' || typeof record.code === 'number' ? record.code : undefined,
    message,
  }
}

function isProviderContentRejection(error: { code?: string | number; message: string }) {
  const code = String(error.code ?? '').toLowerCase()
  const message = error.message.toLowerCase()
  return code === 'content_policy_violation'
    || message.includes('input image data may contain inappropriate content')
    || message.includes('content_policy_violation')
}

function readMessageContent(body: unknown): string {
  const choice = (body as { choices?: Array<{ finish_reason?: unknown; message?: { content?: unknown; refusal?: unknown } }> })?.choices?.[0]
  if (choice?.finish_reason === 'content_filter' || choice?.message?.refusal === true ||
    (typeof choice?.message?.refusal === 'string' && choice.message.refusal.trim())) {
    throw new InvalidModerationResult('refused')
  }
  const content = choice?.message?.content
  if (typeof content === 'string') return content
  if (Array.isArray(content)) {
    return content
      .map(part => (part && typeof part === 'object' && 'text' in part && typeof part.text === 'string' ? part.text : ''))
      .join('')
  }
  throw new InvalidModerationResult('response_shape')
}

/** 单次调用 OpenAI 兼容视觉接口；网络、超时与 5xx 抛出可重试标记，内容拦截直接返回结果。 */
async function requestModerationOnce(
  dataUrl: string,
  config: StudioModerationConfig,
  signal: AbortSignal,
  budget: AbortSignal,
  fetcher: typeof fetch,
  observation: ReturnType<StudioDiagnostics['begin']>,
): Promise<StudioModerationVerdict> {
  const deadline = AbortSignal.any([signal, budget, AbortSignal.timeout(Math.min(config.timeoutMs, REVIEW_BUDGET_MS))])
  const endpoint = `${config.baseUrl.replace(/\/$/, '')}/chat/completions`
  let response: Response
  try {
    response = await fetcher(endpoint, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${config.apiKey}`,
      },
      body: JSON.stringify({
        model: config.model,
        ...REQUEST_OPTIONS,
        messages: [
          {
            role: 'user',
            content: [
              { type: 'text', text: IMAGE_MODERATION_PROMPT },
              { type: 'image_url', image_url: { url: dataUrl } },
            ],
          },
        ],
      }),
      signal: deadline,
      redirect: 'error',
    })
  } catch (error) {
    observation.finish(signal.aborted ? 'cancelled' : deadline.aborted ? 'timeout' : 'transport_error')
    if (signal.aborted) throw error
    throw new RetryableModerationError()
  }

  observation.received(response)
  let body: unknown
  try {
    body = await readStudioJson(response, 64 * 1024, undefined, observation.bodyText)
    deadline.throwIfAborted()
  } catch (error) {
    observation.finish(signal.aborted ? 'cancelled' : deadline.aborted ? 'timeout'
      : error instanceof StudioResponseTooLarge ? 'response_too_large'
      : error instanceof SyntaxError ? 'invalid_json' : 'transport_error')
    signal.throwIfAborted()
    if (deadline.aborted || response.status >= 500 || response.status === 429) throw new RetryableModerationError()
    throw new ApiError(503, 'moderation_unavailable')
  }

  const providerError = readProviderError(body)
  if (providerError) {
    if (isProviderContentRejection(providerError)) {
      observation.finish('blocked', { moderation: { category: 'S5', intensity: 5 } })
      return {
        safe: false,
        category: 'S5',
        intensity: 5,
        reason: `Provider content inspection: ${providerError.message}`.slice(0, MAX_REASON_LENGTH),
      }
    }
    observation.finish('provider_error', { body })
    if (response.status >= 500 || response.status === 429 || providerError.message.toLowerCase().includes('timeout')) {
      throw new RetryableModerationError()
    }
    throw new ApiError(503, 'moderation_unavailable')
  }

  if (!response.ok) {
    observation.finish('http_error', { body })
    if (response.status >= 500 || response.status === 429) throw new RetryableModerationError()
    throw new ApiError(503, 'moderation_unavailable')
  }

  try {
    const verdict = parseStudioModerationResponse(readMessageContent(body))
    if (verdict.safe) observation.finish('ok')
    else observation.finish('blocked', { moderation: verdict })
    return verdict
  } catch (error) {
    if (!(error instanceof InvalidModerationResult)) throw error
    observation.finish('invalid_result', { invalidReason: error.reason })
    if (error.reason === 'verdict_json' || error.reason === 'verdict_fields') throw new RetryableModerationError()
    throw error
  }
}

class RetryableModerationError extends Error {}

/** 可响应客户端取消的退避等待，避免断开连接后继续空等。 */
function waitRetryDelay(ms: number, signal: AbortSignal) {
  if (signal.aborted) return Promise.reject(signal.reason ?? new DOMException('Aborted', 'AbortError'))
  return new Promise<void>((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer)
      reject(signal.reason ?? new DOMException('Aborted', 'AbortError'))
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    signal.addEventListener('abort', onAbort, { once: true })
  })
}

/**
 * 在调用付费生图前审核用户上传或待确认图片：
 * - 命中中国政治人物（S6）抛 422 studio_moderation_political；
 * - 命中其他内容安全违规（S1-S5）抛 422 studio_moderation_unsafe；
 * - 缺配置抛 503 moderation_not_configured；暂时故障最多再试两次，共用 25 秒，仍失败时禁止生图。
 */
export async function moderateStudioImage(
  photo: File,
  env: StudioModerationEnv,
  signal: AbortSignal,
  fetcher: typeof fetch = (input, init) => fetch(input, init),
  retryDelayMs = RETRY_DELAY_MS,
  diagnostics = createStudioDiagnostics(),
): Promise<StudioModerationVerdict> {
  const config = resolveStudioModerationConfig(env)
  if (!config) throw new ApiError(503, 'moderation_not_configured')

  const budget = AbortSignal.timeout(REVIEW_BUDGET_MS)
  const retrySignal = AbortSignal.any([signal, budget])
  const bytes = new Uint8Array(await photo.arrayBuffer())
  const mime = photo.type || 'image/jpeg'
  const dataUrl = `data:${mime};base64,${base64Encode(bytes)}`

  for (let attempt = 0; attempt < 3; attempt++) {
    signal.throwIfAborted()
    if (budget.aborted) break
    try {
      if (attempt > 0 && retryDelayMs > 0) await waitRetryDelay(retryDelayMs * attempt, retrySignal)
      const verdict = await requestModerationOnce(dataUrl, config, signal, budget, fetcher,
        diagnostics.begin('moderation', attempt + 1, { url: config.baseUrl, model: config.model, secret: config.apiKey }))
      if (!verdict.safe) {
        throw new ApiError(422, verdict.category === 'S6' ? 'studio_moderation_political' : 'studio_moderation_unsafe')
      }
      return verdict
    } catch (error) {
      signal.throwIfAborted()
      if (budget.aborted) break
      if (!(error instanceof RetryableModerationError)) throw error
    }
  }
  throw new ApiError(503, 'moderation_unavailable')
}
