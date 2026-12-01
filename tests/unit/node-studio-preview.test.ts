import { readFileSync } from 'node:fs'
import { Hono } from 'hono'
import { afterEach, expect, it, vi } from 'vitest'
import { createNodeStudioPreview } from '../../src/server/platform/node-studio-preview'
import type { StudioPortraitStore } from '../../src/server/platform/studio-portrait-store'
import type { StudioTaskStore } from '../../src/server/platform/studio-task-store'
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
const taskId = '12345678-1234-4123-8123-123456789abd'
const idem = '12345678-1234-4123-8123-123456789abe'
const epoch = 'a'.repeat(40)

/** 模拟 Redis 边界，真实队列的原子性和重启语义由独立 Redis 专项验证。 */
function storages() {
  const portraits = {
    checkAvailable: vi.fn<StudioPortraitStore['checkAvailable']>(async () => {}),
    checkWritable: vi.fn<StudioPortraitStore['checkWritable']>(async () => {}),
    save: vi.fn<StudioPortraitStore['save']>(),
    claim: vi.fn<StudioPortraitStore['claim']>(),
    release: vi.fn<StudioPortraitStore['release']>(),
  } satisfies StudioPortraitStore
  const tasks = {
    epoch: vi.fn<StudioTaskStore['epoch']>(async () => epoch),
    find: vi.fn<StudioTaskStore['find']>(async () => null),
    enqueue: vi.fn<StudioTaskStore['enqueue']>(async () => ({ status: 'accepted', taskId })),
    take: vi.fn<StudioTaskStore['take']>(),
    heartbeat: vi.fn<StudioTaskStore['heartbeat']>(),
    begin: vi.fn<StudioTaskStore['begin']>(),
    checkpoint: vi.fn<StudioTaskStore['checkpoint']>(),
    complete: vi.fn<StudioTaskStore['complete']>(),
    fail: vi.fn<StudioTaskStore['fail']>(),
    status: vi.fn<StudioTaskStore['status']>(async () => null),
    result: vi.fn<StudioTaskStore['result']>(async () => null),
  } satisfies StudioTaskStore
  return { portraits, tasks }
}

function host() {
  const app = new Hono()
  app.onError((error, c) => error instanceof ApiError
    ? c.json({ error: error.code }, error.status as 400)
    : c.json({ error: 'internal_error' }, 500))
  return app
}

function mount(stores = storages(), overrides: Record<string, string> = {}, assetsReady = true) {
  const app = host()
  app.route('/', createNodeStudioPreview({ ...configured, ...overrides }, origin, { assetsReady, ...stores, runQueue: false }))
  return app
}

function head(token?: string) {
  const form = new FormData()
  form.set('file', new File([gridBytes], 'upload.jpg', { type: 'image/jpeg' }))
  if (token) form.set('turnstileToken', token)
  return new Request(origin + '/api/portrait-preview?kind=portrait&subject=cat', {
    method: 'POST', headers: { 'Idempotency-Key': idem, 'X-Studio-Epoch': epoch }, body: form,
  })
}

function json(query: string, payload: unknown) {
  return new Request(origin + '/api/portrait-preview?' + query, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': idem, 'X-Studio-Epoch': epoch },
    body: JSON.stringify(payload),
  })
}

function verification() {
  const verify = vi.fn<typeof fetch>(async () => Response.json({ success: true, action: 'studio_create', hostname: '127.0.0.1' }))
  vi.stubGlobal('fetch', verify)
  return verify
}

afterEach(() => vi.unstubAllGlobals())

it('Node 宣告异步模式和签发版本，资产不齐全时无需访问 Redis', async () => {
  const stores = storages()
  const enabled = await mount(stores).request('/api/portrait-preview')
  expect(enabled.headers.get('Cache-Control')).toBe('no-store')
  await expect(enabled.json()).resolves.toMatchObject({
    available: true, asyncTasks: true, submissionEpoch: epoch,
    sample: false, turnstileSiteKey: 'test-turnstile-site', portraitHandoff: true,
  })
  const missingModels = await mount(stores, {}, false).request('/api/portrait-preview')
  await expect(missingModels.json()).resolves.toMatchObject({ available: false })
  expect(stores.tasks.epoch).toHaveBeenCalledTimes(1)
})

it('头像提交先验证，再立即返回排队编号，丢失响应后复用编号和验证码结果', async () => {
  const verify = verification()
  const stores = storages()
  const app = mount(stores)
  expect((await app.request(head())).status).toBe(400)
  expect(stores.tasks.enqueue).not.toHaveBeenCalled()
  const first = await app.request(head('valid'))
  expect(first.status).toBe(202)
  await expect(first.json()).resolves.toEqual({ taskId })
  expect(stores.tasks.enqueue).toHaveBeenCalledWith(expect.objectContaining({ kind: 'portrait', subject: 'cat', mime: 'image/jpeg' }))
  stores.tasks.find.mockResolvedValueOnce({ status: 'accepted', taskId })
  const repeated = await app.request(head())
  expect(repeated.status).toBe(202)
  await expect(repeated.json()).resolves.toEqual({ taskId })
  expect(verify).toHaveBeenCalledTimes(1)
  expect(verify.mock.calls[0]?.[1]?.signal).toBeInstanceOf(AbortSignal)
  expect(stores.tasks.enqueue).toHaveBeenCalledTimes(1)
})

it('查状态与取图是短请求，工作未完成时拒绝取图', async () => {
  const stores = storages()
  const app = mount(stores)
  stores.tasks.status.mockResolvedValueOnce({ status: 'generating', error: undefined, requestId: idem })
  const pending = await app.request(json('action=status', { taskId }))
  expect(pending.status).toBe(200)
  await expect(pending.json()).resolves.toEqual({ status: 'generating', requestId: idem })
  stores.tasks.result.mockResolvedValueOnce({ status: 'generating' })
  expect((await app.request(json('action=result', { taskId }))).status).toBe(409)
  stores.tasks.result.mockResolvedValueOnce({
    status: 'succeeded', image: new Blob([new Uint8Array(portraitBytes)], { type: 'image/png' }), portraitId,
  })
  const image = await app.request(json('action=result', { taskId }))
  expect(image.status).toBe(200)
  expect(image.headers.get('X-Portrait-ID')).toBe(portraitId)
  expect(await image.arrayBuffer()).toEqual(new Uint8Array(portraitBytes).buffer)
  expect(stores.tasks.enqueue).not.toHaveBeenCalled()
})

it('四宫格只收有效头像 UUID，Redis 重启后旧提交凭证不允许排队', async () => {
  const stores = storages()
  const app = mount(stores)
  expect((await app.request(json('kind=grid', { portraitId: 'invalid' }))).status).toBe(400)
  expect((await app.request(json('kind=grid', { portraitId, subject: 'face' }))).status).toBe(400)
  expect(stores.tasks.enqueue).not.toHaveBeenCalled()
  const grid = await app.request(json('kind=grid&subject=face', { portraitId }))
  expect(grid.status).toBe(202)
  expect(stores.tasks.enqueue).toHaveBeenCalledWith(expect.objectContaining({ kind: 'grid', portraitId }))
  stores.tasks.find.mockResolvedValueOnce({ status: 'stale' })
  const stale = await app.request(json('kind=grid', { portraitId }))
  expect(stale.status).toBe(409)
  await expect(stale.json()).resolves.toEqual({ error: 'studio_task_expired' })
  expect(stores.tasks.enqueue).toHaveBeenCalledTimes(1)
})

it('受理错误区分队列满、头像已认领和已失效，失效任务凭证不能取图', async () => {
  const stores = storages()
  const app = mount(stores)
  stores.tasks.enqueue.mockResolvedValueOnce({ status: 'full' })
    .mockResolvedValueOnce({ status: 'used' }).mockResolvedValueOnce({ status: 'missing' })
  for (const [status, code] of [
    [429, 'studio_task_queue_full'], [409, 'studio_portrait_used'], [404, 'studio_portrait_expired'],
  ]) {
    const response = await app.request(json('kind=grid', { portraitId }))
    expect(response.status).toBe(status)
    await expect(response.json()).resolves.toEqual({ error: code })
  }
  expect((await app.request(json('action=result', { taskId }))).status).toBe(404)
  expect((await app.request(json('action=status', { taskId: 'bad-id' }))).status).toBe(400)
})

it('显式 Redis 地址错误只拒绝创作，不把连接地址放进错误响应', async () => {
  const app = host()
  app.get('/', c => c.text('playground'))
  app.route('/', createNodeStudioPreview({ ...configured, REDIS_URL: 'https://:secret@redis.example' }, origin, { runQueue: false }))
  expect((await app.request('/')).status).toBe(200)
  const status = await app.request('/api/portrait-preview')
  expect(status.status).toBe(503)
  await expect(status.json()).resolves.toEqual({ error: 'studio_portrait_store_misconfigured' })
})
