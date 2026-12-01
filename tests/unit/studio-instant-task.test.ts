import { afterEach, expect, it, vi } from 'vitest'
import { isStudioSubmissionUncertain, keepStudioSubmissionAfterRejection, readStudioResultImage, readStudioTaskId, waitForStudioTask } from '../../src/content/studio-instant-task'

const taskId = '12345678-1234-4123-8123-123456789abc'
const requestId = '11223344-5566-4788-8999-000000000000'

afterEach(() => vi.useRealTimers())

it('补发预检失败仍保留原幂等键，明确失效或冲突才丢弃', () => {
  expect(keepStudioSubmissionAfterRejection(true, 'captcha_failed')).toBe(true)
  expect(keepStudioSubmissionAfterRejection(true, 'studio_task_queue_full')).toBe(true)
  expect(keepStudioSubmissionAfterRejection(false, 'captcha_failed')).toBe(false)
  expect(keepStudioSubmissionAfterRejection(true, 'studio_task_expired')).toBe(false)
  expect(keepStudioSubmissionAfterRejection(true, 'studio_task_idempotency_conflict')).toBe(false)
})

it('取图遇到代理 HTML、空图或缺头像编号时，原任务仍可取图', async () => {
  const read = () => waitForStudioTask(taskId, new AbortController().signal, send, () => {})
  const images = [
    new Response('<html/>', { headers: { 'Content-Type': 'text/html' } }),
    new Response(null, { headers: { 'Content-Type': 'image/png' } }),
    new Response('portrait', { headers: { 'Content-Type': 'image/png' } }),
    new Response('portrait', { headers: { 'Content-Type': 'image/png', 'X-Portrait-ID': requestId } }),
  ]
  const send = vi.fn(async (action: string) => action === 'status'
    ? Response.json({ status: 'succeeded' }) : images.shift()!)
  for (let i = 0; i < 3; i++) {
    await expect(readStudioResultImage(await read(), ['image/png'], true)).resolves.toBeNull()
  }
  const result = await readStudioResultImage(await read(), ['image/png'], true)
  expect(result?.portraitId).toBe(requestId)
  expect(send).toHaveBeenCalledTimes(8)
})

it('成功提交后只用任务编号轮询，临时故障也不重发生成', async () => {
  vi.useFakeTimers()
  const image = new Response(new Blob(['portrait'], { type: 'image/png' }), {
    headers: { 'X-Portrait-ID': requestId },
  })
  const send = vi.fn<(action: string, request: RequestInit) => Promise<Response>>()
    .mockResolvedValueOnce(Response.json({ status: 'queued' }))
    .mockRejectedValueOnce(new Error('temporary network failure'))
    .mockResolvedValueOnce(Response.json({}, { status: 503 }))
    .mockResolvedValueOnce(Response.json({ status: 'moderating' }))
    .mockResolvedValueOnce(Response.json({ status: 'generating' }))
    .mockResolvedValueOnce(Response.json({ status: 'succeeded' }))
    .mockResolvedValueOnce(Response.json({}, { status: 499 }))
    .mockResolvedValueOnce(image)
  const activity = vi.fn()
  const acceptedId = await readStudioTaskId(Response.json({ taskId }, { status: 202 }))
  const result = waitForStudioTask(acceptedId, new AbortController().signal, send, activity)
  await vi.runAllTimersAsync()
  await expect(result).resolves.toBe(image)
  expect(send.mock.calls.map(([action]) => action)).toEqual([
    'status', 'status', 'status', 'status', 'status', 'status', 'result', 'result',
  ])
  for (const [, request] of send.mock.calls) {
    expect(request.method).toBe('POST')
    expect(request.body).toBe(JSON.stringify({ taskId }))
  }
  expect(activity.mock.calls.flat()).toEqual(['queued', 'reconnecting', 'reconnecting', 'moderating', 'generating', 'reconnecting'])
})

it('代理返回 499 时提交状态不明，不能换新编号重发', () => {
  expect(isStudioSubmissionUncertain(499)).toBe(true)
  expect(isStudioSubmissionUncertain(409)).toBe(false)
})

it('失败状态带回原始错误和请求编号，不会取图', async () => {
  const send = vi.fn(async () => Response.json({ status: 'failed', error: 'studio_generation_uncertain', requestId }))
  const response = await waitForStudioTask(taskId, new AbortController().signal, send, vi.fn())
  expect(response.ok).toBe(false)
  expect(response.headers.get('X-Request-ID')).toBe(requestId)
  await expect(response.json()).resolves.toEqual({ error: 'studio_generation_uncertain' })
  expect(send.mock.calls).toHaveLength(1)
})

it('离开页面即撤销轮询等待', async () => {
  vi.useFakeTimers()
  const controller = new AbortController()
  const send = vi.fn(async () => Response.json({ status: 'generating' }))
  const result = waitForStudioTask(taskId, controller.signal, send, vi.fn())
  const stopped = expect(result).rejects.toMatchObject({ name: 'AbortError' })
  await vi.advanceTimersByTimeAsync(0)
  controller.abort()
  await vi.runAllTimersAsync()
  await stopped
  expect(send.mock.calls).toHaveLength(1)
})
