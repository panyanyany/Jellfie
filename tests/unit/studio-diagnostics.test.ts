import { Hono } from 'hono'
import { afterEach, expect, it, vi } from 'vitest'
import { createStudioDiagnostics, withStudioRequest } from '../../src/server/studio-diagnostics'
import { moderateStudioImage } from '../../src/server/studio-image-moderation'
import { generateStudioPreview } from '../../src/server/studio-image-relay'
import { verifyStudioTurnstile } from '../../src/server/turnstile'
import { ApiError } from '../../src/server/util'

const photo = new File(['private-photo'], 'selfie.jpg', { type: 'image/jpeg' })
const env = {
  IMAGE_MODERATION_API_BASE: 'https://moderator.example/v1',
  IMAGE_MODERATION_API_KEY: 'private-api-key',
}

afterEach(() => vi.restoreAllMocks())

it('审核重试与生图拒绝共享响应请求 ID，日志只使用允许的字段', async () => {
  const info = vi.spyOn(console, 'info').mockImplementation(() => {})
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const moderation = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(new Response('private upstream body', { status: 503 }))
    .mockResolvedValueOnce(Response.json({ choices: [{ message: { content: JSON.stringify({
      safe: true, category: 'None', intensity: 1, reason: 'private model output', visible: true, refusal: false,
    }) } }] }))
  const generation = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json({
    error: { code: 'unsupported_parameter', param: 'quality', message: 'Unsupported parameter: quality. private-api-key data:image/jpeg;base64,cHJpdmF0ZS1waG90bw==' },
  }, { status: 400, headers: { 'x-request-id': 'invalid secret value', 'request-id': 'req_test' } }))
  const app = new Hono()
  app.onError((error, c) => error instanceof ApiError ? c.json({ error: error.code }, 422) : c.json({ error: 'unexpected' }, 500))
  app.post('/', c => withStudioRequest(c, async diagnostics => {
    await moderateStudioImage(photo, env, c.req.raw.signal, moderation, 0, diagnostics)
    return new Response(await generateStudioPreview(photo, [{
      endpoint: 'https://relay.example/v1/images/edits?secret=private-query', key: 'private-api-key', model: 'gpt-image-2',
    }], c.req.raw.signal, generation, 'portrait', 'face', undefined, diagnostics))
  }))

  const response = await app.request('/', { method: 'POST' })
  const requestId = response.headers.get('x-request-id')
  expect(requestId).toMatch(/^[a-f0-9-]{36}$/)
  expect(response.headers.get('Access-Control-Expose-Headers')).toContain('X-Request-ID')
  await expect(response.json()).resolves.toEqual({ error: 'studio_generation_rejected' })
  const lines = [...info.mock.calls, ...warn.mock.calls].map(([line]) => String(line))
  const events = lines.map(line => JSON.parse(line))
  expect(events).toHaveLength(4)
  expect(events.every(event => event.request_id === requestId)).toBe(true)
  expect(events).toEqual(expect.arrayContaining([
    expect.objectContaining({ stage: 'moderation', attempt: 1, outcome: 'invalid_json', 'http.response.status_code': 503 }),
    expect.objectContaining({ stage: 'moderation', attempt: 2, outcome: 'ok' }),
    expect.objectContaining({ stage: 'generation', provider_code: 'unsupported_parameter', provider_param: 'quality', provider_body_excerpt: expect.stringContaining('Unsupported parameter: quality.'), upstream_request_id: 'req_test', 'server.address': 'relay.example' }),
    expect.objectContaining({ event: 'studio.request.failed', code: 'studio_generation_rejected' }),
  ]))
  expect(lines.join('\n')).not.toContain('private')
})

it('审核 400 未知结构照样摘录，且不重试', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const upstream = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json(['unknown gateway detail'], { status: 400 }))
  await expect(moderateStudioImage(photo, env, AbortSignal.timeout(1000), upstream, 0)).rejects.toMatchObject({
    status: 503, code: 'moderation_unavailable',
  })
  expect(upstream).toHaveBeenCalledTimes(1)
  expect(warn).toHaveBeenCalledTimes(1)
  const line = String(warn.mock.calls[0]?.[0])
  expect(JSON.parse(line)).toMatchObject({
    stage: 'moderation', 'http.response.status_code': 400, outcome: 'http_error', error_shape: 'unrecognized',
    response_type: 'json',
  })
  expect(JSON.parse(line).provider_body_excerpt).toBe('["unknown gateway detail"]')
})

it('生图重试和换中转时取消响应体，诊断不读取慢正文', async () => {
  const responses = [429, 403].map(status => new Response(new ReadableStream({
    pull: () => new Promise<void>(() => {}),
  }), { status }))
  const readers = responses.map(response => vi.spyOn(response.body!, 'getReader'))
  const send = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(responses[0]!)
    .mockResolvedValueOnce(responses[1]!)
    .mockResolvedValueOnce(new Response(null, { status: 400 }))
  const relays = ['one', 'two'].map(name => ({ endpoint: `https://${name}.example/v1/images/edits`, key: 'private-key', model: 'gpt-image-2' }))

  await expect(generateStudioPreview(photo, relays, AbortSignal.timeout(2000), send))
    .rejects.toMatchObject({ status: 422, code: 'studio_generation_rejected' })
  expect(send.mock.calls.map(([url]) => new URL(String(url)).hostname)).toEqual(['one.example', 'one.example', 'two.example'])
  for (const reader of readers) expect(reader).not.toHaveBeenCalled()
})

it('审核超限后拒绝生成，按原状态决定是否重试', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const send = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(new Response('x'.repeat(65_537), { status: 503 }))
    .mockResolvedValueOnce(new Response('x'.repeat(65_537), { status: 400 }))
  await expect(moderateStudioImage(photo, env, AbortSignal.timeout(2000), send, 0))
    .rejects.toMatchObject({ status: 503, code: 'moderation_unavailable' })
  expect(send).toHaveBeenCalledTimes(2)
  expect(warn.mock.calls.map(([line]) => JSON.parse(String(line)).outcome)).toEqual(['response_too_large', 'response_too_large'])
})

it('本地缺少验证码时无上游记录，Siteverify 拒绝只记录已知错误码', async () => {
  const info = vi.spyOn(console, 'info').mockImplementation(() => {})
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const error = vi.spyOn(console, 'error').mockImplementation(() => {})
  const diagnostics = createStudioDiagnostics()
  const settings = { TURNSTILE_SITE_KEY: 'site-key', TURNSTILE_SECRET_KEY: 'private-turnstile-secret' }
  const send = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json({
    success: false, 'error-codes': ['invalid-input-response', 'private-turnstile-secret'],
  }))
  await expect(verifyStudioTurnstile(settings, null, undefined, 'site.example', send, diagnostics))
    .rejects.toMatchObject({ code: 'captcha_required' })
  expect(send).not.toHaveBeenCalled()
  expect(info).not.toHaveBeenCalled()
  await expect(verifyStudioTurnstile(settings, 'ticket', undefined, 'site.example', send, diagnostics))
    .rejects.toMatchObject({ code: 'captcha_failed' })
  expect(info).toHaveBeenCalledTimes(1)
  const line = String(info.mock.calls[0]?.[0])
  expect(JSON.parse(line)).toMatchObject({
    stage: 'turnstile', 'http.response.status_code': 200, verification_codes: ['invalid-input-response'],
  })
  expect(line).not.toContain('private-turnstile-secret')
  expect(warn).not.toHaveBeenCalled()
  expect(error).not.toHaveBeenCalled()
})

it('非 JSON 400 原样截取前 200 字符并遮盖密钥', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const send = vi.fn<typeof fetch>().mockResolvedValueOnce(new Response('New gateway format: Bearer private-api-key ' + '故'.repeat(400), { status: 400 }))
  await expect(moderateStudioImage(photo, env, AbortSignal.timeout(1000), send, 0))
    .rejects.toMatchObject({ status: 503, code: 'moderation_unavailable' })
  const line = String(warn.mock.calls[0]?.[0])
  expect(JSON.parse(line)).toMatchObject({ provider_body_excerpt: 'New gateway format: [REDACTED] ' + '故'.repeat(169) })
  expect(line).not.toContain('private-api-key')
})

it('遮盖纯文本 Authorization 字段中与本地配置不同的凭据', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const send = vi.fn<typeof fetch>().mockResolvedValueOnce(new Response('Rejected. Authorization: Bearer vendor-value', { status: 400 }))
  await expect(moderateStudioImage(photo, env, AbortSignal.timeout(1000), send, 0))
    .rejects.toMatchObject({ code: 'moderation_unavailable' })
  expect(String(warn.mock.calls[0]?.[0])).not.toContain('vendor-value')
})
