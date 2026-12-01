import { beforeEach, expect, it, vi } from 'vitest'
import { downloadStudioPublicImage } from '../../src/runtime/studio-public-image'
import type { StudioImageDownloadTrace } from '../../src/server/studio-diagnostics'

const { lookup, fetch, makeAgent, destroy } = vi.hoisted(() => ({
  lookup: vi.fn(), fetch: vi.fn(), makeAgent: vi.fn(), destroy: vi.fn(),
}))
vi.mock('node:dns/promises', () => ({ lookup }))
vi.mock('undici', () => ({ Agent: makeAgent, fetch }))

beforeEach(() => {
  lookup.mockReset()
  fetch.mockReset()
  makeAgent.mockReset().mockImplementation(function () { return { destroy } })
  destroy.mockReset().mockResolvedValue(undefined)
})

it.each(['http:', 'https:'])('公网 %s 下载使用 fetch，只向连接器提供已校验的公网地址', async protocol => {
  const addresses = [{ address: '2606:4700::1111', family: 6 }, { address: '8.8.8.8', family: 4 }]
  lookup.mockResolvedValue(addresses)
  fetch.mockResolvedValue(new Response('image'))
  const url = new URL(protocol + '//cdn.example/image')
  const signal = AbortSignal.timeout(1000)
  await expect(downloadStudioPublicImage(url, signal, 5)).resolves.toEqual(new TextEncoder().encode('image'))
  const options = makeAgent.mock.calls[0][0]
  expect(options.autoSelectFamily).toBe(true)
  const resolved = vi.fn()
  options.connect.lookup(url.hostname, { all: true }, resolved)
  expect(resolved).toHaveBeenCalledWith(null, addresses)
  expect(fetch).toHaveBeenCalledWith(url, { signal, dispatcher: expect.any(Object), redirect: 'manual', credentials: 'omit' })
  expect(lookup).toHaveBeenCalledTimes(1)
  expect(destroy).toHaveBeenCalledTimes(1)
})

it('DNS 包含私网地址时在连接前拒绝，并拒绝本机地址', async () => {
  lookup.mockResolvedValue([{ address: '8.8.8.8', family: 4 }, { address: '10.0.0.5', family: 4 }])
  const signal = AbortSignal.timeout(1000)
  await expect(downloadStudioPublicImage(new URL('http://cdn.example/image'), signal, 5)).rejects.toThrow('Invalid image destination')
  await expect(downloadStudioPublicImage(new URL('http://[::1]/image'), signal, 5)).rejects.toThrow('Invalid image destination')
  expect(fetch).not.toHaveBeenCalled()
})

it('拒绝重定向和超限内容', async () => {
  lookup.mockResolvedValue([{ address: '8.8.8.8', family: 4 }])
  fetch.mockResolvedValueOnce(new Response(null, { status: 302, headers: { Location: 'https://elsewhere.example/image' } }))
    .mockResolvedValueOnce(new Response(new Uint8Array(6)))
  const url = new URL('https://cdn.example/image')
  const signal = AbortSignal.timeout(1000)
  const redirect: StudioImageDownloadTrace = {}
  const size: StudioImageDownloadTrace = {}
  await expect(downloadStudioPublicImage(url, signal, 5, redirect)).rejects.toThrow('Image download failed')
  await expect(downloadStudioPublicImage(url, signal, 5, size)).rejects.toThrow('Image exceeds download limit')
  expect(redirect).toMatchObject({ host: 'cdn.example', status: 302, phase: 'connect_or_headers', bytes: 0 })
  expect(size).toMatchObject({ status: 200, phase: 'size_limit', bytes: 6 })
  expect(fetch).toHaveBeenCalledTimes(2)
  expect(destroy).toHaveBeenCalledTimes(2)
})

it('DNS 错误记录网络码和脱敏地址', async () => {
  lookup.mockRejectedValue(Object.assign(new Error('private detail'), { code: 'EAI_AGAIN' }))
  const trace: StudioImageDownloadTrace = {}
  await expect(downloadStudioPublicImage(new URL('https://cdn.example/output.png?sig=secret#fragment'),
    AbortSignal.timeout(1000), 5, trace)).rejects.toThrow('private detail')
  expect(trace).toEqual({
    host: 'cdn.example', url: 'https://cdn.example/output.png', phase: 'dns', bytes: 0, code: 'EAI_AGAIN',
  })
})
