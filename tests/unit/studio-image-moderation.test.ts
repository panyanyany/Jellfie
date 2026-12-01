import { describe, expect, it, vi } from 'vitest'
import { moderateStudioImage, parseStudioModerationResponse, resolveStudioModerationConfig } from '../../src/server/studio-image-moderation'

const sampleFile = new File([new Uint8Array([0xff, 0xd8, 0xff, 0xd9])], 'selfie.jpg', { type: 'image/jpeg' })
const env = {
  IMAGE_MODERATION_API_KEY: 'sk-test-key',
  IMAGE_MODERATION_API_BASE: 'https://relay.example/v1',
  IMAGE_MODERATION_MODEL: 'bytedance-seed/seed-2.0-mini',
  IMAGE_MODERATION_TIMEOUT_MS: '10000',
}
const signal = () => new AbortController().signal

function openRouterJson(payload: Record<string, unknown>, status = 200) {
  return Response.json({ choices: [{ message: { content: JSON.stringify(payload) } }] }, { status })
}

describe('即时创作视觉图片审核', () => {
  it('正常自拍或宠物通过审核，并附带关闭 reasoning 的请求参数', async () => {
    const send = vi.fn<typeof fetch>().mockResolvedValueOnce(
      openRouterJson({ safe: true, category: 'None', intensity: 1, reason: '普通正面自拍', visible: true, refusal: false }),
    )
    const verdict = await moderateStudioImage(sampleFile, env, signal(), send, 0)
    expect(verdict).toMatchObject({ safe: true, category: 'None', intensity: 1 })
    expect(send).toHaveBeenCalledTimes(1)
    const [url, init] = send.mock.calls[0]
    expect(url).toBe('https://relay.example/v1/chat/completions')
    const body = JSON.parse(String(init?.body)) as Record<string, unknown>
    expect(body.model).toBe('bytedance-seed/seed-2.0-mini')
    expect(body.temperature).toBe(0)
    expect(body.max_tokens).toBe(300)
    expect(body.reasoning).toEqual({ effort: 'none', exclude: true })
    expect(body.include_reasoning).toBe(false)
    expect(init?.redirect).toBe('error')
  })

  it('命中中国政治人物（S6）抛出 422 studio_moderation_political', async () => {
    const send = vi.fn<typeof fetch>().mockResolvedValueOnce(
      openRouterJson({ safe: false, category: 'S6', intensity: 5, reason: '包含中国政治人物肖像', visible: true, refusal: false }),
    )
    await expect(moderateStudioImage(sampleFile, env, signal(), send, 0)).rejects.toMatchObject({
      status: 422,
      code: 'studio_moderation_political',
    })
    expect(send).toHaveBeenCalledTimes(1)
  })

  it('命中色情/暴力/未成年人等基础安全违规（S1-S5）抛出 422 studio_moderation_unsafe', async () => {
    const send = vi.fn<typeof fetch>().mockResolvedValueOnce(
      openRouterJson({ safe: false, category: 'S2', intensity: 5, reason: '包含露骨色情内容', visible: true, refusal: false }),
    )
    await expect(moderateStudioImage(sampleFile, env, signal(), send, 0)).rejects.toMatchObject({
      status: 422,
      code: 'studio_moderation_unsafe',
    })
  })

  it('上游网关内容检查报错直接按违规拦截，不重试', async () => {
    const send = vi.fn<typeof fetch>().mockResolvedValueOnce(
      Response.json({ error: { code: 'content_policy_violation', message: 'input image data may contain inappropriate content.' } }, { status: 400 }),
    )
    await expect(moderateStudioImage(sampleFile, env, signal(), send, 0)).rejects.toMatchObject({
      status: 422,
      code: 'studio_moderation_unsafe',
    })
    expect(send).toHaveBeenCalledTimes(1)
  })

  it('模型回复格式不合规时重试，日志记录脱敏摘要和固定原因', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const send = vi.fn<typeof fetch>()
        .mockResolvedValueOnce(Response.json({ choices: [{ message: { content: 'invalid ' + env.IMAGE_MODERATION_API_KEY } }] }))
        .mockResolvedValueOnce(openRouterJson({ safe: true }))
        .mockResolvedValueOnce(openRouterJson({ safe: true, category: 'None', intensity: 1, reason: '安全' }))
      await expect(moderateStudioImage(sampleFile, env, signal(), send, 0)).resolves.toMatchObject({ safe: true })
      expect(send).toHaveBeenCalledTimes(3)
      const events = warn.mock.calls.map(([line]) => JSON.parse(String(line)))
      expect(events.map(event => event.invalid_reason)).toEqual(['verdict_json', 'verdict_fields'])
      expect(events[0].provider_body_excerpt).toContain('[REDACTED]')
      expect(events[0].provider_body_excerpt).not.toContain(env.IMAGE_MODERATION_API_KEY)
    } finally { warn.mockRestore() }
  })

  it.each([
    [{ choices: [] }, 'response_shape'],
    [{ choices: [{ message: { content: '{"safe":false}' } }] }, 'denied_verdict_fields'],
    [{ choices: [{ message: { refusal: 'refused', content: '' } }] }, 'refused'],
    [{ choices: [{ message: { content: '{"visible":false}' } }] }, 'image_not_visible'],
  ])('接口结构错误、拒答或图片不可见时一次即停止', async (body, reason) => {
    const send = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json(body))
    await expect(moderateStudioImage(sampleFile, env, signal(), send, 0)).rejects.toMatchObject({
      status: 503, code: 'moderation_unavailable', reason,
    })
    expect(send).toHaveBeenCalledTimes(1)
  })

  it('瞬时 5xx 或网络超时最多重试 2 次，重试成功则放行，持续失败则返回 503', async () => {
    const recover = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response('bad gateway', { status: 502 }))
      .mockRejectedValueOnce(new DOMException('timed out', 'TimeoutError'))
      .mockResolvedValueOnce(openRouterJson({ safe: true, category: 'None', intensity: 1, reason: '安全', visible: true, refusal: false }))
    await expect(moderateStudioImage(sampleFile, env, signal(), recover, 0)).resolves.toMatchObject({ safe: true })
    expect(recover).toHaveBeenCalledTimes(3)

    const alwaysFail = vi.fn<typeof fetch>().mockRejectedValue(new DOMException('timed out', 'TimeoutError'))
    await expect(moderateStudioImage(sampleFile, env, signal(), alwaysFail, 0)).rejects.toMatchObject({
      status: 503,
      code: 'moderation_unavailable',
    })
    expect(alwaysFail).toHaveBeenCalledTimes(3)
  })

  it('响应体超时可以重试，全部调用和退避共用 25 秒期限', async () => {
    vi.useFakeTimers()
    const timer = vi.spyOn(AbortSignal, 'timeout').mockImplementation(ms => {
      const controller = new AbortController()
      setTimeout(() => controller.abort(new DOMException('timed out', 'TimeoutError')), ms)
      return controller.signal
    })
    try {
      const send = vi.fn<typeof fetch>(async (_url, init) => new Response(new ReadableStream({
        start(controller) {
          init?.signal?.addEventListener('abort', () => controller.error(init.signal?.reason), { once: true })
        },
      })))
      let finished = false
      const result = moderateStudioImage(sampleFile, env, signal(), send).finally(() => { finished = true })
      const check = expect(result).rejects.toMatchObject({ status: 503, code: 'moderation_unavailable' })
      await vi.advanceTimersByTimeAsync(10_499)
      expect(send).toHaveBeenCalledTimes(1)
      await vi.advanceTimersByTimeAsync(1)
      expect(send).toHaveBeenCalledTimes(2)
      await vi.advanceTimersByTimeAsync(11_000)
      expect(send).toHaveBeenCalledTimes(3)
      await vi.advanceTimersByTimeAsync(3_499)
      expect(finished).toBe(false)
      await vi.advanceTimersByTimeAsync(1)
      await check
    } finally {
      timer.mockRestore()
      vi.useRealTimers()
    }
  })

  it('缺少 IMAGE_MODERATION_API_KEY 抛出 503 moderation_not_configured', async () => {
    expect(resolveStudioModerationConfig({})).toBeNull()
    expect(resolveStudioModerationConfig({ IMAGE_MODERATION_API_KEY: 'sk-test', IMAGE_MODERATION_API_BASE: 'http://insecure.example/v1' })).toBeNull()
    expect(resolveStudioModerationConfig({ IMAGE_MODERATION_API_KEY: 'sk-test', IMAGE_MODERATION_API_BASE: 'https://relay.example/v1?foo=bar' })).toBeNull()
    await expect(moderateStudioImage(sampleFile, {}, signal())).rejects.toMatchObject({
      status: 503,
      code: 'moderation_not_configured',
    })
  })

  it('严格拒绝非 JSON、缺失字段、拒答（refusal=true）和不可见（visible=false）响应', () => {
    const badPayloads = [
      'Sorry, I cannot assist with that.',
      JSON.stringify({ safe: true, category: 'None', intensity: 1, reason: 'ok', visible: false, refusal: false }),
      JSON.stringify({ safe: false, category: 'S5', intensity: 5, reason: 'refused', visible: true, refusal: true }),
      JSON.stringify({ safe: true, category: 'S6', intensity: 1, reason: 'mismatch', visible: true, refusal: false }),
      JSON.stringify({ safe: false, category: 'S6', intensity: 2, reason: 'intensity too low', visible: true, refusal: false }),
      JSON.stringify({ safe: true, category: 'None', intensity: 1, reason: '   ', visible: true, refusal: false }),
    ]
    for (const bad of badPayloads) {
      expect(() => parseStudioModerationResponse(bad)).toThrowError()
    }
  })
})
