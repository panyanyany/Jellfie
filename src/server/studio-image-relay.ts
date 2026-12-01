import { defApiModel, defApiOrigin, defApiRequestTooLarge, defApiSubmit, requestDefApiImage, resumeDefApiImage, startStudioSubmission, type StudioGenerationLifecycle } from './studio-defapi'
import { createStudioDiagnostics, readStudioJson, type StudioImageDownloadTrace } from './studio-diagnostics'
import { site } from '#/config/site'
import { isStudioGridSize, type StudioSubject } from '#/shared/studio-grid'
import { sniffImageType } from './image-type'
import { readStudioPhotoSize } from './studio-photo'
import { ApiError } from './util'

const maxImageBytes = 10 * 1024 * 1024
// 四格的位置对应试玩状态。用五官动作描述表情，避免把捏脸和受击画成动作场景。
const expressionSheetPrompt = [
  'Create a square 2×2 photographic expression sheet, with four equal square tiles and one isolated, front-facing head per tile.',
  'Use the reference for the identity, hair or fur, and lighting. Keep the head centered at the same scale and angle in all tiles. Leave clear space around the entire head, from the top of the hair or ears to the bottom of the chin. Use the same flat solid background throughout, with no grid lines or labels.',
  'Top left: calm. Eyes naturally open, eyebrows relaxed, and lips resting together.',
  'Top right: panic. Open both eyes very wide with centered irises looking straight ahead, raise both eyebrows high in alarm, and open the mouth in a startled terrified gasp. Use only the subject’s own facial muscles.',
  'Bottom left: wince. Squeeze both eyes shut, draw the brows together, and press the lips into a tight line.',
  'Bottom right: surprise. Open both eyes wide, raise both eyebrows, and open the mouth into a small round O.',
  'Render only the head in each tile. Omit everything else from the reference. No hands, fingers, arms, paws, shoulders, clothing, props, injuries, motion lines, symbols, or other effects anywhere in the image. Change only the facial expression between tiles.',
].join('\n')

// 第一步只分离头部，保留原照细节，供用户确认后再制作表情。
const portraitPrompt = [
  'Extract and isolate the single existing head from the reference photo. Center the entire head on a high-resolution square canvas, with clear space above the hair, beside the ears, and below the chin.',
  'Keep the face as it appears in the source, including the original expression, gaze, facial proportions, skin tone and texture, hairline, hairstyle, ears, and natural asymmetry.',
  'Replace the surroundings with a plain light warm gray background. Remove shoulders, clothes, hands, objects, and text. Preserve the natural lighting on the head.',
  'Do not beautify, retouch, smooth skin, reshape facial features, stylize, or invent details.',
].join('\n')

const catPortraitPrompt = [
  'Isolate the head of the cat in the reference on a square light warm gray background. Center the entire head with clear margins around both ears and every whisker.',
  'Keep the same cat, including its ears, whiskers, fur color and markings, eye color, head shape and natural expression.',
  'Remove bodies, paws, collars, props and text. Preserve the original angle. Do not stylize or invent occluded features.',
].join('\n')

// 猫的耳尖与胡须属于外轮廓，四格只改变脸部内部的纹理。
const catExpressionSheetPrompt = [
  'Create a square 2×2 photographic expression sheet, with one head of the same cat per equal square tile and no labels or grid lines.',
  'Keep head angle, scale, position, coat markings, ear tips and whisker outlines stable in all tiles. Use one plain background and leave room around the full silhouette.',
  'Top left: calm. Relax the eyes and muzzle.',
  'Top right: stretch. Widen both eyes slightly and tense the cheek fur.',
  'Bottom left: impact. Narrow the eyes and tighten the muzzle, leaving both eyes visible.',
  'Bottom right: rebound. Open both eyes wider and part the mouth slightly.',
  'Change only eyes, muzzle and cheeks. No extra animals, bodies, paws, hands, objects, injuries or effects.',
].join('\n')

/** 保持原有四格调用兼容，头像请求显式选择单图。 */
export function studioPreviewImageKind(kind: string | undefined) {
  if (kind === undefined || kind === 'grid') return 'grid'
  if (kind === 'portrait') return 'portrait'
  throw new ApiError(400, 'studio_invalid_image_kind')
}

/** 保留缺省人像协议，显式不支持的主体在付费请求前拒绝。 */
export function studioPreviewSubject(subject: string | undefined): StudioSubject {
  if (subject === undefined || subject === 'face') return 'face'
  if (subject === 'cat') return 'cat'
  throw new ApiError(400, 'studio_invalid_subject')
}

export type StudioRelay = { endpoint: string; key: string; model: string; resultHost?: string; protocol?: 'defapi' }

/** 校验完成的编辑接口配置。错误信息由调用入口生成，避免暴露原始配置。 */
function parseStudioRelay({ endpoint, key, model = 'gpt-image-2', resultHost }: Record<string, unknown>): StudioRelay {
  const url = new URL(String(endpoint))
  if (url.protocol !== 'https:' || url.username || url.password || url.hash || url.search || !url.pathname.endsWith('/images/edits')
    || typeof key !== 'string' || !key.trim() || /[\r\n]/.test(key)
    || typeof model !== 'string' || !/^gpt-image-[\w.-]+$/.test(model)
    || (resultHost !== undefined && (typeof resultHost !== 'string'
      || !/^(?:[a-z0-9-]+\.)+[a-z][a-z0-9-]+$/.test(resultHost)))) throw new Error()
  return { endpoint: url.href, key: key.trim(), model, ...(resultHost ? { resultHost } : {}) }
}

/** 兼容 Workers 及原有部署使用的 JSON 中转数组。 */
export function studioRelays(secret: string | undefined): StudioRelay[] {
  if (!secret?.trim()) return []
  try {
    const rows: unknown = JSON.parse(secret)
    if (!Array.isArray(rows) || rows.length < 1 || rows.length > 3) throw new Error()
    return rows.map(row => parseStudioRelay(row))
  } catch {
    throw new ApiError(503, 'studio_unavailable')
  }
}

/** Node 用编号配置中转。只要填写一组，就整套使用编号配置，避免混用两份密钥。 */
export function studioRelaysFromEnvironment(env: Record<string, string | undefined>): StudioRelay[] {
  const relays: StudioRelay[] = []
  for (const number of [1, 2, 3]) {
    const prefix = `STUDIO_IMAGE_RELAY_${number}_`
    const base = env[prefix + 'BASE_URL']?.trim()
    const key = env[prefix + 'KEY']
    const model = env[prefix + 'MODEL']?.trim() || undefined
    if (!base && !key?.trim() && !model) continue
    if (!base || !key?.trim()) {
      throw new ApiError(503, 'studio_unavailable', `Missing ${prefix}${base ? 'KEY' : 'BASE_URL'}`)
    }
    let endpoint: URL
    try {
      endpoint = new URL(base)
      const path = endpoint.pathname.replace(/\/+$/, '')
      if (endpoint.protocol !== 'https:' || endpoint.username || endpoint.password || endpoint.search || endpoint.hash) throw new Error()
      if (endpoint.origin === defApiOrigin) {
        if (!['', '/v1', '/api/gpt-image/gen'].includes(path)) throw new Error()
      } else {
        if (!path.endsWith('/v1')) throw new Error()
        endpoint.pathname = path + '/images/edits'
      }
    } catch {
      throw new ApiError(503, 'studio_unavailable', `Invalid ${prefix}BASE_URL`)
    }
    if (/[\r\n]/.test(key)) throw new ApiError(503, 'studio_unavailable', `Invalid ${prefix}KEY`)
    if (endpoint.origin === defApiOrigin) {
      if (model && model !== defApiModel && model !== 'gpt-image-2') throw new ApiError(503, 'studio_unavailable', `Invalid ${prefix}MODEL`)
      relays.push({ endpoint: defApiSubmit, key: key.trim(), model: defApiModel, protocol: 'defapi' })
      continue
    }
    if (model && !/^gpt-image-[\w.-]+$/.test(model)) throw new ApiError(503, 'studio_unavailable', `Invalid ${prefix}MODEL`)
    relays.push(parseStudioRelay({ endpoint: endpoint.href, key, model }))
  }
  if (!relays.length) return studioRelays(env.STUDIO_IMAGE_RELAYS)
  // 配置 DefAPI 即启用首选；同协议内保持编号顺序。
  return [...relays.filter(relay => relay.protocol === 'defapi'), ...relays.filter(relay => relay.protocol !== 'defapi')]
}

/** 限制实际读取量，防止异常 multipart 或响应绕过长度头。 */
async function readBounded(stream: ReadableStream<Uint8Array<ArrayBuffer>> | null, limit: number, code: string) {
  if (!stream) throw new ApiError(400, code)
  const reader = stream.getReader()
  const chunks: Uint8Array<ArrayBuffer>[] = []
  let size = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) return await new Blob(chunks).arrayBuffer()
      size += value.byteLength
      if (size > limit) {
        await reader.cancel()
        throw new ApiError(413, code)
      }
      chunks.push(value)
    }
  } finally { reader.releaseLock() }
}

/** 只接受可识别的照片，并在同一次 multipart 解析中提取可选 Turnstile 票据。 */
export async function readStudioPreviewSubmission(request: Request): Promise<{ file: File; turnstileToken: string | null }> {
  const max = site.upload.maxBytes + 65536
  const type = request.headers.get('content-type') ?? ''
  if (!type.startsWith('multipart/form-data;')) throw new ApiError(400, 'missing_file')
  if (Number(request.headers.get('content-length')) > max) throw new ApiError(413, 'file_too_large')
  const body = await readBounded(request.body, max, 'file_too_large')
  const form = await new Response(body, { headers: { 'content-type': type } }).formData().catch(() => null)
  const file = form?.get('file')
  if (!file || typeof file === 'string') throw new ApiError(400, 'missing_file')
  if (file.size > site.upload.maxBytes) throw new ApiError(413, 'file_too_large')
  const bytes = new Uint8Array(await file.arrayBuffer()), contentType = sniffImageType(bytes)
  if (!contentType || !readStudioPhotoSize(bytes, contentType)) throw new ApiError(415, 'unsupported_file_type')
  const extension = contentType === 'image/jpeg' ? 'jpg' : contentType.split('/')[1]
  const rawToken = form?.get('turnstileToken')
  const turnstileToken = typeof rawToken === 'string' && rawToken.trim() ? rawToken.trim() : null
  return {
    file: new File([bytes], `reference.${extension}`, { type: contentType }),
    turnstileToken,
  }
}

/** 仅需照片文件的既有调用入口，复用单次 multipart 解析。 */
export async function readStudioPreviewFile(request: Request) {
  return (await readStudioPreviewSubmission(request)).file
}

type RelayImage = { b64_json?: unknown; url?: unknown }

type StudioImageDownload = (url: URL, signal: AbortSignal, limit: number, trace?: StudioImageDownloadTrace) => Promise<Uint8Array<ArrayBuffer>>

/** 优先接收 Base64。URL 下载交给宿主，默认保留 Workers 的固定域名规则。 */
async function readRelayImage(image: RelayImage | undefined, relay: StudioRelay, signal: AbortSignal, request: typeof fetch, invalidCode: string, download?: StudioImageDownload, trace?: StudioImageDownloadTrace) {
  if (typeof image?.b64_json === 'string' && image.b64_json.length <= Math.ceil(maxImageBytes * 4 / 3) + 4 && image.b64_json.trim()) {
    const binary = atob(image.b64_json)
    const bytes = new Uint8Array(binary.length)
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
    return bytes
  }
  if (trace) trace.phase = 'url'
  if (typeof image?.url !== 'string') throw new Error('Missing relay image')
  const url = new URL(image.url)
  if (download) return download(url, signal, maxImageBytes, trace)
  if (url.protocol !== 'https:' || url.hostname !== relay.resultHost || url.port || url.username || url.password) {
    throw new Error('Invalid relay image origin')
  }
  const response = await request(url, { redirect: 'error', signal, credentials: 'omit' })
  if (!response.ok) {
    await response.body?.cancel()
    throw new Error('Unable to download relay image')
  }
  return new Uint8Array(await readBounded(response.body, maxImageBytes, invalidCode))
}

/** 同步与异步中转共用最终图片校验。 */
function validatedStudioImage(bytes: Uint8Array<ArrayBuffer>, kind: 'grid' | 'portrait') {
  const type = sniffImageType(bytes), size = type && readStudioPhotoSize(bytes, type)
  const validSize = size && (kind === 'portrait'
    ? size[0] === size[1] && size[0] >= 1024 && size[0] <= 4096
    : isStudioGridSize(...size))
  return type && validSize && bytes.length <= maxImageBytes ? new Blob([bytes], { type }) : null
}

/** 明确限流才重试；网络和未知受理状态绝不自动重复付费提交。 */
export async function generateStudioPreview(
  photo: File, relays: readonly StudioRelay[], signal: AbortSignal,
  request: typeof fetch = (input, init) => fetch(input, init), kind: 'grid' | 'portrait' = 'grid', subject: StudioSubject = 'face',
  download?: StudioImageDownload,
  diagnostics = createStudioDiagnostics(),
  lifecycle?: StudioGenerationLifecycle,
) {
  const invalidCode = kind === 'portrait' ? 'studio_invalid_portrait' : 'studio_invalid_grid'
  const prompts = subject === 'cat'
    ? { portrait: catPortraitPrompt, grid: catExpressionSheetPrompt }
    : { portrait: portraitPrompt, grid: expressionSheetPrompt }
  /** 新提交与恢复查询使用同一成品下载及图片校验边界。 */
  async function resultFromDefApi(result: { imageUrl: string; deadline: AbortSignal }, relay: StudioRelay, relayIndex: number) {
    const { imageUrl, deadline } = result
    // 中转地址和成品下载分别记录，取图日志不带签名查询参数。
    const observation = diagnostics.begin('generation_result', 1, { url: relay.endpoint, model: relay.model, relay: relayIndex + 1 })
    const trace: StudioImageDownloadTrace | undefined = download ? {} : undefined
    const bytes = await readRelayImage({ url: imageUrl }, relay, deadline, request, invalidCode, download, trace).then(image => {
      deadline.throwIfAborted()
      return image
    }).catch(() => {
      observation.finish(signal.aborted ? 'cancelled' : deadline.aborted ? 'timeout' : 'result_unavailable', { download: trace })
      throw new ApiError(502, deadline.aborted ? 'studio_generation_uncertain' : invalidCode)
    })
    const image = validatedStudioImage(bytes, kind)
    if (!image) {
      observation.finish('invalid_result', { download: trace })
      throw new ApiError(502, invalidCode)
    }
    observation.finish('ok', { download: trace })
    return image
  }

  if (lifecycle?.resumeDefApi) {
    const checkpoint = lifecycle.resumeDefApi
    const relay = relays[checkpoint.relayIndex]
    if (relay?.protocol !== 'defapi' || !download) throw new ApiError(502, 'studio_generation_uncertain')
    const resumed = await resumeDefApiImage(checkpoint, kind, relay.key, signal, request, diagnostics)
    return resultFromDefApi(resumed, relay, checkpoint.relayIndex)
  }
  let requestTooLarge = false
  for (const [relayIndex, relay] of relays.entries()) {
    if (relay.protocol === 'defapi') {
      if (!download) throw new ApiError(503, 'studio_unavailable')
      const submitted = await requestDefApiImage(photo, prompts[kind], kind, relay.key, signal, request, diagnostics, relayIndex + 1, lifecycle)
      if (submitted === defApiRequestTooLarge) {
        requestTooLarge = true
        continue
      }
      if (!submitted) continue
      return resultFromDefApi(submitted, relay, relayIndex)
    }
    for (let attempt = 0; attempt < 3; attempt++) {
      const form = new FormData()
      form.set('model', relay.model)
      form.set('prompt', prompts[kind])
      if (kind === 'portrait') form.set('quality', 'high')
      form.set('size', '1024x1024')
      form.set('n', '1')
      form.set('image', photo)
      if (relay.resultHost) {
        form.set('response_format', 'url')
        form.set('output_format', 'webp')
      }
      const observation = diagnostics.begin('generation', attempt + 1, {
        url: relay.endpoint, model: relay.model, relay: relayIndex + 1, secret: relay.key,
      })
      let deadline = signal
      let response: Response
      try {
        deadline = (await startStudioSubmission(signal, lifecycle)).deadline
        response = await request(relay.endpoint, {
          method: 'POST', headers: { Authorization: `Bearer ${relay.key}`, Accept: 'application/json' },
          body: form, signal: deadline, redirect: 'error',
        })
        deadline.throwIfAborted()
      } catch {
        observation.finish(signal.aborted ? 'cancelled' : deadline.aborted ? 'timeout' : 'transport_error')
        throw new ApiError(502, 'studio_generation_uncertain')
      }
      observation.received(response)
      if (!response.ok) {
        const retry = response.status === 429
        const failover = [401, 403, 404].includes(response.status)
        if (retry || failover) {
          // 这些状态只靠响应头决定下一步，诊断不会占用下一次提交的期限。
          await response.body?.cancel()
          observation.finish('http_error')
          if (retry) continue
          break
        }
        const body = await readStudioJson(response, 16 * 1024, 500, observation.bodyText).catch(() => undefined)
        observation.finish('http_error', { body })
        // 端到端超时或代理断开无法证明供应商未接单，不能释放头像用于再次付费。
        if (response.status >= 500 || response.status === 408 || response.status === 499) {
          throw new ApiError(502, 'studio_generation_uncertain')
        }
        throw new ApiError(422, 'studio_generation_rejected')
      }
      const record = await readBounded(response.body, Math.ceil(maxImageBytes * 4 / 3) + 65536, invalidCode)
        .then(buffer => {
          deadline.throwIfAborted()
          return JSON.parse(new TextDecoder().decode(buffer)) as { data?: RelayImage[] }
        })
        .catch(error => {
          observation.finish(signal.aborted ? 'cancelled' : deadline.aborted ? 'timeout'
            : error instanceof SyntaxError ? 'invalid_json'
            : error instanceof ApiError && error.status === 413 ? 'response_too_large' : 'transport_error')
          throw new ApiError(502, deadline.aborted ? 'studio_generation_uncertain' : invalidCode)
        })
      const image = Array.isArray(record?.data) ? record.data[0] : undefined
      const trace: StudioImageDownloadTrace | undefined = download ? {} : undefined
      const bytes = await readRelayImage(image, relay, deadline, request, invalidCode, download, trace)
        .then(image => {
          deadline.throwIfAborted()
          return image
        })
        .catch(() => {
          observation.finish(signal.aborted ? 'cancelled' : deadline.aborted ? 'timeout' : 'result_unavailable', { download: trace })
          throw new ApiError(502, deadline.aborted ? 'studio_generation_uncertain' : invalidCode)
        })
      const result = validatedStudioImage(bytes, kind)
      if (!result) {
        observation.finish('invalid_result', { download: trace })
        throw new ApiError(502, invalidCode)
      }
      observation.finish('ok', { download: trace })
      return result
    }
  }
  if (requestTooLarge) throw new ApiError(413, 'studio_generation_image_too_large')
  throw new ApiError(503, 'studio_unavailable')
}
