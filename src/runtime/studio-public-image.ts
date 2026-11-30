import { lookup } from 'node:dns/promises'
import { addAbortListener } from 'node:events'
import { get as getHttp } from 'node:http'
import { get as getHttps } from 'node:https'
import { BlockList, isIP } from 'node:net'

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

/** Node 直连已校验的地址，保留原域名做 Host 和 TLS 校验。 */
export async function downloadStudioPublicImage(url: URL, signal: AbortSignal, limit: number) {
  if (!['http:', 'https:'].includes(url.protocol) || url.port || url.username || url.password) {
    throw new Error('Invalid image URL')
  }
  signal.throwIfAborted()
  const hostname = url.hostname.replace(/^\[|\]$/g, '')
  const family = isIP(hostname)
  const addresses = family ? [{ address: hostname, family }] : await lookupImageHost(hostname, signal)
  signal.throwIfAborted()
  const target = addresses[0]
  // 拒绝混合公网与私网的 DNS 结果。连接复用或二次解析会绕过已校验地址。
  if (!target || addresses.some(({ address }) => !isPublicAddress(address))) throw new Error('Invalid image destination')

  const get = url.protocol === 'https:' ? getHttps : getHttp
  return new Promise<Uint8Array<ArrayBuffer>>((resolve, reject) => {
    const request = get(url, {
      agent: false, signal, family: target.family,
      lookup: (_hostname, _options, callback) => callback(null, target.address, target.family),
    }, async response => {
      try {
        if (response.statusCode !== 200) throw new Error('Image download failed')
        const chunks: Buffer[] = []
        let length = 0
        for await (const chunk of response) {
          const bytes: Buffer = chunk
          length += bytes.length
          if (length > limit) throw new Error('Image exceeds download limit')
          chunks.push(bytes)
        }
        resolve(new Uint8Array(Buffer.concat(chunks, length)))
      } catch (error) {
        response.destroy()
        reject(error)
      }
    })
    request.once('error', reject)
  })
}
