import { lookup } from 'node:dns/promises'
import { addAbortListener } from 'node:events'
import { Agent, fetch } from 'undici'
import { BlockList, isIP } from 'node:net'
import type { StudioImageDownloadTrace } from '../server/studio-diagnostics'

const nonPublicV4 = new BlockList()
for (const [address, prefix] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
  ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24],
  ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24],
  ['203.0.113.0', 24], ['224.0.0.0', 3],
] as const) nonPublicV4.addSubnet(address, prefix, 'ipv4')

const globalV6 = new BlockList()
globalV6.addSubnet('2000::', 3, 'ipv6')
const specialV6 = new BlockList()
for (const [address, prefix] of [
  ['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20],
] as const) specialV6.addSubnet(address, prefix, 'ipv6')

/** 过滤保留地址以及能映射到其他地址空间的 IPv6 范围。 */
function isPublicAddress(address: string) {
  const family = isIP(address)
  if (family === 4) return !nonPublicV4.check(address, 'ipv4')
  return family === 6 && globalV6.check(address, 'ipv6') && !specialV6.check(address, 'ipv6')
}

/** DNS 解析与下载共用截止时间，取消期间不发起连接。 */
async function lookupImageHost(hostname: string, signal: AbortSignal) {
  let listener: ReturnType<typeof addAbortListener> | undefined
  try {
    const aborted = new Promise<never>((_resolve, reject) => {
      listener = addAbortListener(signal, () => reject(signal.reason))
    })
    return await Promise.race([lookup(hostname, { all: true }), aborted])
  } finally {
    listener?.[Symbol.dispose]()
  }
}

/** Node 直连已校验的地址，保留原域名做 Host 和 TLS 校验。诊断只保留精简字段。 */
export async function downloadStudioPublicImage(url: URL, signal: AbortSignal, limit: number, trace: StudioImageDownloadTrace = {}) {
  if (url.protocol === 'http:' || url.protocol === 'https:') {
    trace.host = url.hostname
    trace.url = (url.origin + url.pathname).slice(0, 512)
  }
  trace.phase = 'url'
  trace.bytes = 0
  try {
    return await download(url, signal, limit, trace)
  } catch (error) {
    const failure = error instanceof Error && error.cause instanceof Error ? error.cause : error
    if (failure instanceof Error && 'code' in failure && typeof failure.code === 'string'
      && /^(?:E[A-Z0-9_]+|UND_ERR_[A-Z0-9_]+|ABORT_ERR|CERT_[A-Z0-9_]+|UNABLE_[A-Z0-9_]+|DEPTH_[A-Z0-9_]+|SELF_SIGNED_[A-Z0-9_]+)$/.test(failure.code)
      && failure.code.length <= 64) trace.code = failure.code
    throw error
  }
}

/** 更新当前失败阶段与接收字节，保留原下载行为。 */
async function download(url: URL, signal: AbortSignal, limit: number, trace: StudioImageDownloadTrace) {
  if (!['http:', 'https:'].includes(url.protocol) || url.port || url.username || url.password) {
    throw new Error('Invalid image URL')
  }
  signal.throwIfAborted()
  const hostname = url.hostname.replace(/^\[|\]$/g, '')
  const family = isIP(hostname)
  trace.phase = 'dns'
  const addresses = family ? [{ address: hostname, family }] : await lookupImageHost(hostname, signal)
  signal.throwIfAborted()
  trace.phase = 'address_check'
  const target = addresses[0]
  // 拒绝混合公网与私网的 DNS 结果。连接复用或二次解析会绕过已校验地址。
  if (!target || addresses.some(({ address }) => !isPublicAddress(address))) throw new Error('Invalid image destination')

  // 每次下载使用独立的连接器，仅向连接层提供本次已验证的 DNS 结果。
  const dispatcher = new Agent({
    autoSelectFamily: true,
    connect: {
      lookup: (_hostname, options, callback) => {
        if (options.all) callback(null, addresses)
        else callback(null, target.address, target.family)
      },
    },
  })
  trace.phase = 'connect_or_headers'
  try {
    const response = await fetch(url, { dispatcher, signal, redirect: 'manual', credentials: 'omit' })
    trace.status = response.status
    if (response.status !== 200 || !response.body) throw new Error('Image download failed')
    trace.phase = 'body'
    const reader = response.body.getReader()
    const chunks: Uint8Array[] = []
    let length = 0
    try {
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        length += value.byteLength
        trace.bytes = length
        if (length > limit) {
          trace.phase = 'size_limit'
          throw new Error('Image exceeds download limit')
        }
        chunks.push(value)
      }
    } finally {
      reader.releaseLock()
    }
    trace.phase = 'complete'
    return new Uint8Array(Buffer.concat(chunks, length))
  } finally {
    // 中止读流、超限或拒绝重定向时也释放当前下载的连接。
    await dispatcher.destroy()
  }
}
