import { readFileSync } from 'node:fs'
import { Hono } from 'hono'
import { afterEach, expect, it, vi } from 'vitest'
import { createNodeStudioPreview } from '../../src/server/platform/node-studio-preview'
import type { StudioPortraitStore } from '../../src/server/platform/studio-portrait-store'
import type { StudioSubject } from '../../src/shared/studio-grid'
import { ApiError } from '../../src/server/util'

const origin = 'http://127.0.0.1:4173'
const configured = {
  STUDIO_IMAGE_RELAY_1_BASE_URL: 'https://relay.example/v1/',
  STUDIO_IMAGE_RELAY_1_KEY: 'test-relay-key',
  TURNSTILE_SECRET_KEY: 'test-turnstile-secret',
  TURNSTILE_SITE_KEY: 'test-turnstile-site',
  IMAGE_MODERATION_API_BASE: 'https://moderation.example/v1',
  IMAGE_MODERATION_API_KEY: 'test-moderation-key',
}
const portraitBytes = readFileSync('public/jellfie/demo.png')
const gridBytes = readFileSync('public/jellfie/studio-demo-grid.jpg')
const portraitId = '12345678-1234-4123-8123-123456789abc'

/** 同步两个请求的先后顺序，无需用计时器猜测上游是否已收到提交。 */
function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(complete => { resolve = complete })
  return { promise, resolve }
}

/** Redis 边界替身；原子认领和有效期由真实 Redis 专项证明。 */
function testStore() {
  let record: { image: Blob; subject: StudioSubject; claimId?: string } | undefined
  return {
    checkAvailable: vi.fn(async () => {}),
    checkWritable: vi.fn(async () => {}),
    save: vi.fn(async (image: Blob, subject: StudioSubject) => {
      record = { image, subject }
      return portraitId
    }),
    async claim(id) {
      if (id !== portraitId || !record) return { status: 'missing' }
      if (record.claimId) return { status: 'used' }
      record.claimId = 'test-claim'
      return { status: 'claimed', ...record, claimId: record.claimId }
    },
    async release(id, claimId) {
      if (id === portraitId && record?.claimId === claimId) record.claimId = undefined
    },
  } satisfies StudioPortraitStore
}

function mount(portraits = testStore(), overrides: Record<string, string> = {}, assetsReady = true) {
  const app = new Hono()
  app.onError((error, c) => error instanceof ApiError
    ? c.json({ error: error.code }, error.status as 400)
    : c.json({ error: 'internal_error' }, 500))
  app.route('/', createNodeStudioPreview({ ...configured, ...overrides }, origin, { assetsReady, portraits }))
  return app
}

function postHead(token?: string) {
  const form = new FormData()
  form.set('file', new File([gridBytes], 'upload.jpg', { type: 'image/jpeg' }))
  if (token) form.set('turnstileToken', token)
  return new Request(origin + '/api/portrait-preview?kind=portrait&subject=cat', { method: 'POST', body: form })
}

function postGrid(input: unknown = { portraitId }) {
  return new Request(origin + '/api/portrait-preview?kind=grid&subject=face', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input),
  })
}

function upstream() {
  const verify = vi.fn(() => Response.json({ success: true, action: 'studio_create', hostname: '127.0.0.1' }))
  const moderate = vi.fn<() => Response>(() => Response.json({ choices: [{ message: {
    content: JSON.stringify({ safe: true, category: 'None', intensity: 1, reason: 'allowed' }),
  } }] }))
  const generate = vi.fn<(form: FormData) => Response | Promise<Response>>(() =>
    Response.json({ data: [{ b64_json: portraitBytes.toString('base64') }] }))
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const host = new URL(url).hostname
    if (host === 'challenges.cloudflare.com') return verify()
    if (host === 'moderation.example') return moderate()
    if (host === 'relay.example' && init?.body instanceof FormData) return generate(init.body)
    throw new Error('Unexpected external request in Studio test')
  }))
  return { verify, moderate, generate }
}

afterEach(() => vi.unstubAllGlobals())

it('Node 创作状态声明临时头像模式，且需要完整服务配置', async () => {
  const enabled = await mount().request('/api/portrait-preview')
  expect(enabled.headers.get('Cache-Control')).toBe('no-store')
  await expect(enabled.json()).resolves.toEqual({
    available: true, sample: false, turnstileSiteKey: 'test-turnstile-site', portraitHandoff: true,
  })
  const disabled = await mount(testStore(), { IMAGE_MODERATION_API_KEY: '' }).request('/api/portrait-preview')
  await expect(disabled.json()).resolves.toMatchObject({ available: false })
  const missingModels = await mount(testStore(), {}, false).request('/api/portrait-preview')
  await expect(missingModels.json()).resolves.toMatchObject({ available: false })
})

it('第一步验证后返回头像和 ID，第二步仅用 ID 取得实际头像及原主体', async () => {
  const service = upstream()
  const app = mount()
  const denied = await app.request(postHead())
  expect(denied.status).toBe(400)
  expect(service.generate).not.toHaveBeenCalled()
  const head = await app.request(postHead('valid'))
  expect(head.status).toBe(200)
  expect(head.headers.get('X-Portrait-ID')).toBe(portraitId)
  expect(head.headers.get('Cache-Control')).toBe('no-store')
  expect(await head.arrayBuffer()).toEqual(new Uint8Array(portraitBytes).buffer)
  service.generate.mockImplementationOnce(() => Response.json({ data: [{ b64_json: gridBytes.toString('base64') }] }))
  const grid = await app.request(postGrid())
  expect(grid.status).toBe(200)
  expect(service.verify).toHaveBeenCalledTimes(1)
  expect(service.moderate).toHaveBeenCalledTimes(2)
  const form = service.generate.mock.calls[1][0]
  expect(form.get('prompt')).toMatch(/cat/i)
  const uploaded = form.get('image')
  expect(uploaded).toBeInstanceOf(File)
  expect(await (uploaded as File).arrayBuffer()).toEqual(new Uint8Array(portraitBytes).buffer)
})

it.each([408, 499, 500])('明确被中转拒绝的四格可以重试，HTTP %i 受理不明后禁止再次付费', async status => {
  const service = upstream()
  const app = mount()
  expect((await app.request(postHead('valid'))).status).toBe(200)

  service.generate.mockImplementationOnce(() => new Response(null, { status: 400 }))
  expect((await app.request(postGrid())).status).toBe(422)
  service.generate.mockImplementationOnce(() => new Response(null, { status }))
  const uncertain = await app.request(postGrid())
  expect(uncertain.status).toBe(502)
  await expect(uncertain.json()).resolves.toEqual({ error: 'studio_generation_uncertain' })
  const repeated = await app.request(postGrid())
  expect(repeated.status).toBe(409)
  await expect(repeated.json()).resolves.toEqual({ error: 'studio_portrait_used' })
  expect(service.generate).toHaveBeenCalledTimes(3)
})

it('无效 ID、过期 ID、额外字段和上传四格图片均不能触发生图', async () => {
  const service = upstream()
  const app = mount()
  const malformed = await app.request(postGrid({ portraitId: 'not-an-id' }))
  expect(malformed.status).toBe(400)
  await expect(malformed.json()).resolves.toEqual({ error: 'studio_portrait_expired' })
  const missing = await app.request(postGrid())
  expect(missing.status).toBe(404)
  expect((await app.request(postGrid({ portraitId, subject: 'cat' }))).status).toBe(400)
  const form = new FormData()
  form.set('file', new File([gridBytes], 'upload.jpg'))
  expect((await app.request(origin + '/api/portrait-preview?kind=grid', { method: 'POST', body: form })).status).toBe(400)
  expect(service.moderate).not.toHaveBeenCalled()
  expect(service.generate).not.toHaveBeenCalled()
})

it('审核拦截不付费，Redis 连接异常与头像失效返回不同提示', async () => {
  const service = upstream()
  const portraits = testStore()
  const app = mount(portraits)
  const unavailable = new ApiError(503, 'studio_portrait_store_unavailable')
  portraits.checkAvailable.mockRejectedValueOnce(unavailable)
  const status = await app.request('/api/portrait-preview')
  expect(status.status).toBe(503)
  await expect(status.json()).resolves.toEqual({ error: 'studio_portrait_store_unavailable' })
  expect(status.headers.get('X-Request-ID')).toBeTruthy()
  portraits.checkWritable.mockRejectedValueOnce(unavailable)
  expect((await app.request(postHead('valid'))).status).toBe(503)
  expect(service.moderate).not.toHaveBeenCalled()
  expect(service.generate).not.toHaveBeenCalled()

  expect((await app.request(postHead('valid'))).status).toBe(200)
  service.moderate.mockImplementationOnce(() => Response.json({ choices: [{ message: {
    content: JSON.stringify({ safe: false, category: 'S6', intensity: 5, reason: 'blocked' }),
  } }] }))
  expect((await app.request(postGrid())).status).toBe(422)
  expect(service.generate).toHaveBeenCalledTimes(1)
})

it('同时确认同一个头像，只有先认领的请求能付费且成功后不能重发', async () => {
  const service = upstream()
  const app = mount()
  expect((await app.request(postHead('valid'))).status).toBe(200)
  const started = deferred<void>()
  const ready = deferred<Response>()
  service.generate.mockImplementationOnce(() => { started.resolve(); return ready.promise })
  const first = app.request(postGrid())
  try {
    await started.promise
    expect((await app.request(postGrid())).status).toBe(409)
  } finally {
    ready.resolve(Response.json({ data: [{ b64_json: gridBytes.toString('base64') }] }))
  }
  expect((await first).status).toBe(200)
  expect((await app.request(postGrid())).status).toBe(409)
  expect(service.generate).toHaveBeenCalledTimes(2)
})

it('释放认领失败时保留原审核错误，并以请求编号记录清理故障', async () => {
  const service = upstream()
  const store = testStore()
  const app = mount(store)
  expect((await app.request(postHead('valid'))).status).toBe(200)
  service.moderate.mockImplementationOnce(() => Response.json({ choices: [{ message: {
    content: JSON.stringify({ safe: false, category: 'S6', intensity: 5, reason: 'blocked' }),
  } }] }))
  const release = vi.spyOn(store, 'release').mockRejectedValueOnce(new Error('private Redis detail'))
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  try {
    const response = await app.request(postGrid())
    expect(response.status).toBe(422)
    await expect(response.json()).resolves.toEqual({ error: 'studio_moderation_political' })
    expect(warn).toHaveBeenCalledWith(JSON.stringify({
      event: 'studio.portrait.release_failed', request_id: response.headers.get('X-Request-ID'),
    }))
    expect(JSON.stringify(warn.mock.calls)).not.toContain('private Redis detail')
    expect(service.generate).toHaveBeenCalledTimes(1)
    expect((await app.request(postGrid())).status).toBe(409)
  } finally {
    warn.mockRestore()
    release.mockRestore()
  }
})

it('显式 Redis 地址错误只拒绝创作，不把连接地址放进错误响应', async () => {
  const app = new Hono()
  app.onError((error, c) => error instanceof ApiError
    ? c.json({ error: error.code }, error.status as 400)
    : c.json({ error: 'internal_error' }, 500))
  app.get('/', c => c.text('playground'))
  app.route('/', createNodeStudioPreview({ ...configured, REDIS_URL: 'https://:secret@redis.example' }, origin))
  expect((await app.request('/')).status).toBe(200)
  const status = await app.request('/api/portrait-preview')
  expect(status.status).toBe(503)
  await expect(status.json()).resolves.toEqual({ error: 'studio_portrait_store_misconfigured' })
})
