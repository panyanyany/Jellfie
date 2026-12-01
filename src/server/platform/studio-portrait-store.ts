import type Redis from 'ioredis'
import { ReplyError } from 'ioredis'
import { connectionUrl, NativeConfigurationError, optional, type NativeConfigurationInput } from '../../runtime/native-config-values'
import type { StudioSubject } from '../../shared/studio-grid'
import { ApiError } from '../util'
import { createApiRedis, type ApiRedis } from './redis-api'
import { RedisUnavailableError } from './redis-errors'

/** 只有独立 Node 创作可在没有配置时连接本机 Redis。 */
export function studioPortraitRedisUrl(env: NativeConfigurationInput) {
  if (!optional(env, 'REDIS_URL')) return 'redis://127.0.0.1:6379'
  const value = connectionUrl(env, 'REDIS_URL', ['redis:', 'rediss:'])
  const url = new URL(value)
  try {
    decodeURIComponent(url.username)
    decodeURIComponent(url.password)
  } catch {
    throw new NativeConfigurationError('REDIS_URL', 'invalid credentials encoding')
  }
  if (url.search || url.port === '0' || !/^\/?(?:[0-9]+)?$/.test(url.pathname)) {
    throw new NativeConfigurationError('REDIS_URL', 'unsupported database or options')
  }
  return value
}

const lifetimeSeconds = 30 * 60
const imageTypes = new Set(['image/jpeg', 'image/png', 'image/webp'])
const redisDependencyErrors = /^(?:(?:READONLY|OOM|MISCONF|NOREPLICAS|NOAUTH|WRONGPASS|NOPERM|LOADING|MASTERDOWN|CLUSTERDOWN|BUSY|MOVED|ASK)\b|ERR The user executing the script can't run this command)/

// 只接受当前 Redis 进程写入的头部图。重启、故障转移或载入旧快照时，不能丢了认领后重复付费。
export const readStudioRedisServerId = `
local serverId = string.match(redis.call('INFO', 'server'), 'run_id:([0-9a-f]+)')
if not serverId or string.len(serverId) ~= 40 then
  return redis.error_reply('LOADING Studio Redis server identity unavailable')
end`

// 图片、过期时间和认领状态属于同一个哈希。淘汰或过期后不会留下仍可付费的半份记录。
const savePortrait = `
if not redis.acl_check_cmd or not redis.acl_check_cmd('EXPIRE', KEYS[1], ARGV[4]) then
  return redis.error_reply('NOPERM Studio portrait expiry permission required')
end
if redis.call('EXISTS', KEYS[1]) == 1 then return 0 end
${readStudioRedisServerId}
redis.call('HSET', KEYS[1], 'image', ARGV[1], 'type', ARGV[2], 'subject', ARGV[3], 'server', serverId)
redis.call('EXPIRE', KEYS[1], ARGV[4])
return 1`
const claimPortrait = `
if redis.call('PTTL', KEYS[1]) <= 0 then return {'missing'} end
${readStudioRedisServerId}
if redis.call('HGET', KEYS[1], 'server') ~= serverId then return {'missing'} end
if redis.call('HEXISTS', KEYS[1], 'claim') == 1 then return {'used'} end
local record = redis.call('HMGET', KEYS[1], 'image', 'type', 'subject')
if not record[1] or not record[2] or not record[3] then return {'missing'} end
redis.call('HSET', KEYS[1], 'claim', ARGV[1])
return {'claimed', record[1], record[2], record[3]}`
const releasePortrait = `
if redis.call('HGET', KEYS[1], 'claim') == ARGV[1] then
  return redis.call('HDEL', KEYS[1], 'claim')
end
return 0`

type StudioPortraitClaim =
  | { status: 'missing' }
  | { status: 'used' }
  | { status: 'claimed'; claimId: string; image: Blob; subject: StudioSubject }

/** 头像和任务使用同一来源边界，防止共用 Redis 的站点串读。 */
export function studioRedisOriginKey(origin: string) {
  return Buffer.from(new URL(origin).origin).toString('base64url')
}

export function studioPortraitRedisPrefix(origin: string) {
  return 'jellfie:studio:portrait:v1:' + studioRedisOriginKey(origin) + ':'
}

/** 创作共用 Redis 失败映射，服务端错误不包含连接参数。 */
export function studioRedisExecutor(redis: ApiRedis | (() => ApiRedis)) {
  return async function run<T>(command: (client: Redis) => Promise<T>) {
    try { return await (typeof redis === 'function' ? redis() : redis).run(command) }
    catch (error) {
      if (error instanceof NativeConfigurationError ||
        (error instanceof Error && error instanceof ReplyError && error.message === 'ERR DB index is out of range')) {
        throw new ApiError(503, 'studio_portrait_store_misconfigured', undefined, { cause: error })
      }
      if (error instanceof RedisUnavailableError ||
        (error instanceof Error && error instanceof ReplyError && redisDependencyErrors.test(error.message))) {
        throw new ApiError(503, 'studio_portrait_store_unavailable', undefined, { cause: error })
      }
      throw error
    }
  }
}

/** 隔离不同访问来源的草稿，复用无重放、有界的 Redis 连接。 */
export function createStudioPortraitStore(redis: ApiRedis | (() => ApiRedis), origin: string) {
  const prefix = studioPortraitRedisPrefix(origin)
  const key = (id: string) => prefix + id
  const run = studioRedisExecutor(redis)

  return {
    /** 状态查询仅检查连接，不为匿名 GET 写入 Redis。 */
    async checkAvailable() {
      if (await run(client => client.ping()) !== 'PONG') throw new Error('Unexpected Studio Redis readiness result')
    },
    /** 在可能产生费用前检测连接、只读状态和可预知的写入故障。 */
    async checkWritable() {
      const probe = prefix + 'health:' + crypto.randomUUID()
      const result = await run(client => client.eval(savePortrait, 1, probe, '1', 'image/png', 'face', 5))
      if (result !== 1) throw new Error('Unexpected Studio Redis probe result')
    },
    /** 只有整份草稿保存成功后才向调用者返回可用 UUID。 */
    async save(image: Blob, subject: StudioSubject): Promise<string> {
      if (!image.size || !imageTypes.has(image.type)) throw new Error('Invalid Studio portrait')
      const id = crypto.randomUUID()
      const bytes = Buffer.from(await image.arrayBuffer())
      const saved = await run(client => client.eval(savePortrait, 1, key(id), bytes, image.type, subject, lifetimeSeconds))
      if (saved !== 1) throw new Error('Failed to reserve a unique Studio portrait ID')
      return id
    },
    /** 原子读取并认领；对成功和不确定结果只保留同一个认领标记直至到期。 */
    async claim(id: string): Promise<StudioPortraitClaim> {
      const claimId = crypto.randomUUID()
      const result = await run(client => client.callBuffer('EVAL', claimPortrait, 1, key(id), claimId))
      if (!Array.isArray(result) || !Buffer.isBuffer(result[0])) throw new Error('Invalid Studio Redis reply')
      const status = result[0].toString()
      if (status === 'missing' || status === 'used') return { status }
      const [, image, mime, mode] = result
      if (status !== 'claimed' || !Buffer.isBuffer(image) || !image.length || !Buffer.isBuffer(mime) || !Buffer.isBuffer(mode)) {
        throw new Error('Invalid Studio portrait record')
      }
      const type = mime.toString(), subject = mode.toString()
      if (!imageTypes.has(type) || (subject !== 'face' && subject !== 'cat')) throw new Error('Invalid Studio portrait metadata')
      return { status: 'claimed', claimId, image: new Blob([new Uint8Array(image)], { type }), subject }
    },
    /** 仅清理自己的认领；过期或失联时绝不重新创建草稿，保留原定 TTL。 */
    async release(id: string, claimId: string) {
      await run(client => client.eval(releasePortrait, 1, key(id), claimId))
    },
  }
}

export type StudioPortraitStore = ReturnType<typeof createStudioPortraitStore>

/** 只在实际读取创作仓储时校验配置并建立连接。 */
export function createNodeStudioRedis(env: NativeConfigurationInput) {
  let redis: ApiRedis | undefined
  return () => redis ??= createApiRedis(studioPortraitRedisUrl(env), { verifyDatabaseSelection: true })
}

export function createNodeStudioPortraitStore(env: NativeConfigurationInput, origin: string) {
  return createStudioPortraitStore(createNodeStudioRedis(env), origin)
}
