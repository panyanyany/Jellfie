import type { StudioSubject } from '../../shared/studio-grid'
import type { ApiRedis } from './redis-api'
import { readStudioRedisServerId, studioPortraitRedisPrefix, studioRedisExecutor, studioRedisOriginKey } from './studio-portrait-store'

const activeTtl = 30 * 60
const queueLimit = 8
const leaseMs = 30_000

type Kind = 'portrait' | 'grid'
type Stage = 'queued' | 'moderating' | 'generating'
type Status = Stage | 'succeeded' | 'failed'

export type StudioTaskCheckpoint = { taskId: string; relayIndex: number; deadlineAt: number; acceptedAt?: number }
export type StudioClaimedTask = {
  taskId: string
  leaseId: string
  stage: Stage
  kind: Kind
  subject: StudioSubject
  image: Buffer
  mime: string
  requestId: string
  portraitId?: string
  checkpoint?: StudioTaskCheckpoint
}

type Admission = (
  | { kind: 'portrait'; subject: StudioSubject; image: Buffer; mime: string }
  | { kind: 'grid'; portraitId: string }
) & { key: string; epoch: string; requestId: string }

type AdmissionResult = { status: 'accepted'; taskId: string }
  | { status: 'stale' | 'full' | 'missing' | 'used' | 'conflict' }

// 有效提交凭证最长 20 分钟，短于幂等记录的保留期。生产 Redis 禁止提前淘汰任务凭证。
const submissionEpoch = `
${readStudioRedisServerId}
local memory = redis.call('INFO', 'memory')
local maximum = string.match(memory, 'maxmemory:([0-9]+)')
local policy = string.match(memory, 'maxmemory_policy:([%w-]+)')
if not maximum or (maximum ~= '0' and policy ~= 'noeviction') then
  return redis.error_reply('MISCONF Studio Redis requires noeviction')
end
local bucket = math.floor(tonumber(redis.call('TIME')[1]) / 600)
local function epochAt(value) return redis.sha1hex(serverId .. ':' .. value) end`

// 与已接受任务匹配时允许取回原任务，不能因读取耗时重新提交。
const admissionLookup = `
${submissionEpoch}
local existing = redis.call('HMGET', KEYS[1], 'task', 'kind', 'server', 'epoch')
if existing[1] then
  if existing[3] ~= serverId then return {'stale'} end
  if existing[2] ~= ARGV[2] or existing[4] ~= ARGV[1] then return {'conflict'} end
  return {'accepted', existing[1]}
end
if ARGV[1] ~= epochAt(bucket) and ARGV[1] ~= epochAt(bucket - 1) then return {'stale'} end`
const findAdmission = admissionLookup + "\nreturn {'new'}"

// 在同一条脚本里写入输入图、唯一提交凭证与队列，同时为四宫格保留头像认领。
const enqueue = `
${admissionLookup}
local picture, mime, subject = ARGV[7], ARGV[8], ARGV[9]
if ARGV[2] == 'grid' then
  if redis.call('PTTL', KEYS[4]) <= 0 or redis.call('HGET', KEYS[4], 'server') ~= serverId then return {'missing'} end
  if redis.call('HEXISTS', KEYS[4], 'claim') == 1 then return {'used'} end
  local portrait = redis.call('HMGET', KEYS[4], 'image', 'type', 'subject')
  picture, mime, subject = portrait[1], portrait[2], portrait[3]
  if not picture or not mime or not subject then return {'missing'} end
end
if redis.call('ZCARD', KEYS[3]) >= tonumber(ARGV[10]) then return {'full'} end
if not redis.acl_check_cmd('HSET', KEYS[2], 'status', 'queued')
   or not redis.acl_check_cmd('HSET', KEYS[1], 'task', ARGV[3])
   or not redis.acl_check_cmd('EXPIRE', KEYS[2], ARGV[4])
   or not redis.acl_check_cmd('EXPIRE', KEYS[1], ARGV[4])
   or not redis.acl_check_cmd('ZADD', KEYS[3], ARGV[5], ARGV[3])
   or (ARGV[2] == 'grid' and not redis.acl_check_cmd('HSET', KEYS[4], 'claim', ARGV[3])) then
  return redis.error_reply('NOPERM Studio task enqueue permission required')
end
redis.call('HSET', KEYS[2], 'server', serverId, 'status', 'queued', 'kind', ARGV[2], 'image', picture,
  'mime', mime, 'subject', subject, 'request', ARGV[6], 'portrait', ARGV[11], 'idempotency', KEYS[1])
redis.call('EXPIRE', KEYS[2], ARGV[4])
redis.call('HSET', KEYS[1], 'task', ARGV[3], 'kind', ARGV[2], 'server', serverId, 'epoch', ARGV[1])
redis.call('EXPIRE', KEYS[1], ARGV[4])
redis.call('ZADD', KEYS[3], ARGV[5], ARGV[3])
if ARGV[2] == 'grid' then redis.call('HSET', KEYS[4], 'claim', ARGV[3]) end
return {'accepted', ARGV[3]}`

// 排队与租约使用同一个有序集合。进程退出后到期的任务可由新的进程接手。
const take = `
${readStudioRedisServerId}
local next = redis.call('ZRANGEBYSCORE', KEYS[1], '-inf', ARGV[1], 'LIMIT', 0, 1)
if not next[1] then return {} end
local job = ARGV[4] .. next[1]
local stage = redis.call('HGET', job, 'status')
if redis.call('HGET', job, 'server') ~= serverId or not stage or stage == 'succeeded' or stage == 'failed' then
  redis.call('ZREM', KEYS[1], next[1])
  return {'skip'}
end
local values = redis.call('HMGET', job, 'kind', 'subject', 'image', 'mime', 'request', 'portrait', 'checkpoint')
if not values[3] then
  redis.call('ZREM', KEYS[1], next[1])
  return {'skip'}
end
if stage == 'queued' and values[1] == 'portrait' then
  stage = 'moderating'
  redis.call('HSET', job, 'status', stage)
end
redis.call('HSET', job, 'lease', ARGV[3])
redis.call('ZADD', KEYS[1], ARGV[2], next[1])
redis.call('EXPIRE', job, ARGV[5])
redis.call('EXPIRE', redis.call('HGET', job, 'idempotency'), ARGV[5])
return {next[1], stage, unpack(values)}`

const ownsTask = `
${readStudioRedisServerId}
if redis.call('HGET', KEYS[1], 'server') ~= serverId
   or redis.call('HGET', KEYS[1], 'lease') ~= ARGV[2] then return 0 end`

const heartbeat = `
${ownsTask}
redis.call('ZADD', KEYS[2], ARGV[3], ARGV[1])
redis.call('EXPIRE', KEYS[1], ARGV[4])
redis.call('EXPIRE', redis.call('HGET', KEYS[1], 'idempotency'), ARGV[4])
return 1`

const begin = `
${ownsTask}
redis.call('HSET', KEYS[1], 'status', 'generating')
redis.call('HDEL', KEYS[1], 'checkpoint')
return 1`

const checkpoint = `
${ownsTask}
redis.call('HSET', KEYS[1], 'checkpoint', ARGV[3])
return 1`

const finish = `
${ownsTask}
if ARGV[3] == 'succeeded' then
  redis.call('HSET', KEYS[1], 'status', ARGV[3], 'result', ARGV[5], 'resultType', ARGV[6], 'resultPortrait', ARGV[4])
else
    if ARGV[8] == '1' and redis.call('HGET', KEYS[3], 'claim') == ARGV[1] then
    redis.call('HDEL', KEYS[3], 'claim')
  end
  redis.call('HSET', KEYS[1], 'status', ARGV[3], 'error', ARGV[4])
end
redis.call('HDEL', KEYS[1], 'image', 'mime', 'lease', 'checkpoint')
redis.call('ZREM', KEYS[2], ARGV[1])
redis.call('EXPIRE', KEYS[1], ARGV[7])
redis.call('EXPIRE', redis.call('HGET', KEYS[1], 'idempotency'), ARGV[7])
return 1`

const read = `
${readStudioRedisServerId}
if redis.call('HGET', KEYS[1], 'server') ~= serverId then return {} end
local stage = redis.call('HGET', KEYS[1], 'status')
if ARGV[1] == 'result' and stage == 'succeeded' then
  return redis.call('HMGET', KEYS[1], 'status', 'result', 'resultType', 'resultPortrait')
end
return redis.call('HMGET', KEYS[1], 'status', 'error', 'request')`

const asText = (value: unknown) => Buffer.isBuffer(value) ? value.toString() : ''

/** 保存有期限的创作任务并协调跨进程的队列租约。 */
export function createStudioTaskStore(redis: ApiRedis | (() => ApiRedis), origin: string) {
  const run = studioRedisExecutor(redis)
  const prefix = 'jellfie:studio:task:v1:' + studioRedisOriginKey(origin) + ':'
  const taskPrefix = prefix + 'job:'
  const queue = prefix + 'queue'
  const job = (taskId: string) => taskPrefix + taskId
  const idem = (key: string) => prefix + 'idem:' + key
  const portraitKey = (id: string) => studioPortraitRedisPrefix(origin) + id

  /** Redis Lua 的启用路径固定，二进制图像仅从 callBuffer 取回。 */
  async function binary(script: string, keys: string[], ...args: (string | Buffer | number)[]) {
    const value = await run(client => client.callBuffer('EVAL', script, keys.length, ...keys, ...args))
    if (!Array.isArray(value)) throw new Error('Invalid Studio task reply')
    return value
  }

  function admissionReply(values: unknown[]): AdmissionResult {
    const status = asText(values[0]), taskId = asText(values[1])
    if (status === 'accepted' && taskId) return { status, taskId }
    if (status === 'stale' || status === 'full' || status === 'missing' || status === 'used' || status === 'conflict') return { status }
    throw new Error('Invalid Studio task admission')
  }

  async function update(script: string, task: StudioClaimedTask, ...args: (string | Buffer | number)[]) {
    return await run(client => client.eval(script, 3, job(task.taskId), queue, portraitKey(task.portraitId ?? ''),
      task.taskId, task.leaseId, ...args)) === 1
  }

  return {
    /** 客户端仅拿到不可反推服务器运行编号的提交版本。 */
    async epoch() {
      const result = await run(client => client.eval(submissionEpoch + '\nreturn epochAt(bucket)', 0))
      if (typeof result !== 'string') throw new Error('Invalid Studio task epoch')
      return result
    },
    async find(key: string, epoch: string, kind: Kind) {
      const values = await binary(findAdmission, [idem(key)], epoch, kind)
      return asText(values[0]) === 'new' ? null : admissionReply(values)
    },
    async enqueue(input: Admission) {
      const taskId = crypto.randomUUID()
      const portraitId = input.kind === 'grid' ? input.portraitId : ''
      const values = await binary(enqueue,
        [idem(input.key), job(taskId), queue, portraitKey(portraitId)],
        input.epoch, input.kind, taskId, activeTtl, Date.now(), input.requestId,
        input.kind === 'portrait' ? input.image : '', input.kind === 'portrait' ? input.mime : '',
        input.kind === 'portrait' ? input.subject : '', queueLimit, portraitId)
      return admissionReply(values)
    },
    async take(): Promise<StudioClaimedTask | 'skip' | null> {
      const leaseId = crypto.randomUUID(), now = Date.now()
      const result = await binary(take, [queue], now, now + leaseMs, leaseId, taskPrefix, activeTtl)
      const taskId = asText(result[0])
      if (!taskId) return null
      if (taskId === 'skip') return 'skip'
      const stage = asText(result[1]), kind = asText(result[2]), subject = asText(result[3]), image = result[4]
      if ((stage !== 'queued' && stage !== 'moderating' && stage !== 'generating') || (kind !== 'portrait' && kind !== 'grid') ||
        (subject !== 'face' && subject !== 'cat') || !Buffer.isBuffer(image)) throw new Error('Invalid Studio queued task')
      const encoded = asText(result[8])
      return {
        taskId, leaseId, stage, kind, subject, image, mime: asText(result[5]), requestId: asText(result[6]),
        portraitId: asText(result[7]) || undefined, checkpoint: encoded ? JSON.parse(encoded) as StudioTaskCheckpoint : undefined,
      }
    },
    heartbeat: (task: StudioClaimedTask) => update(heartbeat, task, Date.now() + leaseMs, activeTtl),
    begin: (task: StudioClaimedTask) => update(begin, task),
    checkpoint: (task: StudioClaimedTask, status: StudioTaskCheckpoint) => update(checkpoint, task, JSON.stringify(status)),
    async complete(task: StudioClaimedTask, image: Blob, portraitId?: string) {
      return update(finish, task, 'succeeded', portraitId ?? '', Buffer.from(await image.arrayBuffer()), image.type, activeTtl)
    },
    fail: (task: StudioClaimedTask, code: string, releasePortrait: boolean) =>
      update(finish, task, 'failed', code, '', '', activeTtl, releasePortrait && task.portraitId ? '1' : '0'),
    async status(taskId: string) {
      const result = await binary(read, [job(taskId)], 'status')
      const status = asText(result[0]) as Status
      return status ? { status, error: asText(result[1]) || undefined, requestId: asText(result[2]) || undefined } : null
    },
    async result(taskId: string) {
      const result = await binary(read, [job(taskId)], 'result')
      const status = asText(result[0]) as Status
      if (!status) return null
      if (status !== 'succeeded') return { status } as const
      if (!Buffer.isBuffer(result[1])) throw new Error('Invalid Studio task image')
      return { status, image: new Blob([new Uint8Array(result[1])], { type: asText(result[2]) }), portraitId: asText(result[3]) || undefined } as const
    },
  }
}

export type StudioTaskStore = ReturnType<typeof createStudioTaskStore>
