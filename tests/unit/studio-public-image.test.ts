import { EventEmitter } from 'node:events'
import { Readable } from 'node:stream'
import { beforeEach, expect, it, vi } from 'vitest'
import { downloadStudioPublicImage } from '../../src/runtime/studio-public-image'

const { lookup, get } = vi.hoisted(() => ({ lookup: vi.fn(), get: vi.fn() }))
vi.mock('node:dns/promises', () => ({ lookup }))
vi.mock('node:http', () => ({ get }))
vi.mock('node:https', () => ({ get }))

beforeEach(() => {
  lookup.mockReset()
  get.mockReset()
})

it.each(['http:', 'https:'])('公网 %s 下载以已校验地址连接，并保留 URL 域名', async protocol => {
  lookup.mockResolvedValue([{ address: '8.8.8.8', family: 4 }])
  get.mockImplementation((url, options, receive) => {
    expect(url.hostname).toBe('cdn.example')
    const resolved = vi.fn()
    options.lookup(url.hostname, {}, resolved)
    expect(resolved).toHaveBeenCalledWith(null, '8.8.8.8', 4)
    expect(options.agent).toBe(false)
    receive(Object.assign(Readable.from([Buffer.from('image')]), { statusCode: 200 }))
    return new EventEmitter()
  })
  await expect(downloadStudioPublicImage(new URL(protocol + '//cdn.example/image'), AbortSignal.timeout(1000), 5))
    .resolves.toEqual(new TextEncoder().encode('image'))
  expect(lookup).toHaveBeenCalledTimes(1)
})

it('DNS 包含私网地址时在连接前拒绝，并拒绝本机地址', async () => {
  lookup.mockResolvedValue([{ address: '8.8.8.8', family: 4 }, { address: '10.0.0.5', family: 4 }])
  const signal = AbortSignal.timeout(1000)
  await expect(downloadStudioPublicImage(new URL('http://cdn.example/image'), signal, 5)).rejects.toThrow('Invalid image destination')
  await expect(downloadStudioPublicImage(new URL('http://[::1]/image'), signal, 5)).rejects.toThrow('Invalid image destination')
  expect(get).not.toHaveBeenCalled()
})

it('拒绝重定向和超限内容', async () => {
  lookup.mockResolvedValue([{ address: '8.8.8.8', family: 4 }])
  get.mockImplementationOnce((_url, _options, receive) => {
    receive(Object.assign(Readable.from([]), { statusCode: 302 }))
    return new EventEmitter()
  }).mockImplementationOnce((_url, _options, receive) => {
    receive(Object.assign(Readable.from([Buffer.alloc(6)]), { statusCode: 200 }))
    return new EventEmitter()
  })
  const url = new URL('https://cdn.example/image')
  const signal = AbortSignal.timeout(1000)
  await expect(downloadStudioPublicImage(url, signal, 5)).rejects.toThrow('Image download failed')
  await expect(downloadStudioPublicImage(url, signal, 5)).rejects.toThrow('Image exceeds download limit')
  expect(get).toHaveBeenCalledTimes(2)
})
