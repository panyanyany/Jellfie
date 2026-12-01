import { createStudioDiagnostics } from '../studio-diagnostics'
import { moderateStudioImage, type StudioModerationEnv } from '../studio-image-moderation'
import { generateStudioPreview, type StudioRelay } from '../studio-image-relay'
import { downloadStudioPublicImage } from '../../runtime/studio-public-image'
import { ApiError } from '../util'
import type { StudioPortraitStore } from './studio-portrait-store'
import type { StudioClaimedTask, StudioTaskStore } from './studio-task-store'

const idleMs = 2_000
const heartbeatMs = 10_000
const safeGridErrors = new Set(['studio_generation_rejected', 'studio_generation_image_too_large', 'studio_unavailable'])

/** 每个宿主一次只处理一个任务，队列由 Redis 保留，任务本身不依赖浏览器连接。 */
export function createStudioTaskRunner(store: StudioTaskStore, portraits: StudioPortraitStore, env: StudioModerationEnv, relays: StudioRelay[]) {
  let timer: ReturnType<typeof setTimeout> | undefined
  let running = false
  let degraded = false

  async function execute(task: StudioClaimedTask) {
    const signal = new AbortController()
    let active = true
    const diagnostics = createStudioDiagnostics(task.requestId)
    let mayHaveSubmitted = task.stage === 'generating'
    let heartbeat: ReturnType<typeof setTimeout> | undefined
    const scheduleHeartbeat = () => {
      if (!active) return
      heartbeat = setTimeout(async () => {
        try {
          if (await store.heartbeat(task)) scheduleHeartbeat()
          else signal.abort()
        } catch { signal.abort() }
      }, heartbeatMs)
      heartbeat.unref()
    }

    scheduleHeartbeat()
    try {
      if (mayHaveSubmitted && !task.checkpoint) throw new ApiError(502, 'studio_generation_uncertain')
      const suffix = task.mime === 'image/jpeg' ? 'jpg' : task.mime.split('/')[1]
      const file = new File([new Uint8Array(task.image)], 'portrait.' + suffix, { type: task.mime })
      // 只有提取头部接收用户上传。四格输入来自入队时认领的 Redis 成品。
      if (!mayHaveSubmitted && task.kind === 'portrait') {
        await moderateStudioImage(file, env, signal.signal, undefined, undefined, diagnostics)
      }

      const image = await generateStudioPreview(file, relays, signal.signal, undefined, task.kind, task.subject,
        downloadStudioPublicImage, diagnostics, {
          resumeDefApi: task.checkpoint,
          beforeSubmit: async () => {
            // 先持久化可能付费的状态。Redis 响应不明时不发新的上游请求。
            mayHaveSubmitted = true
            if (!await store.begin(task)) throw new ApiError(502, 'studio_generation_uncertain')
          },
          onDefApiAccepted: async checkpoint => {
            if (!await store.checkpoint(task, checkpoint)) throw new ApiError(502, 'studio_generation_uncertain')
          },
        })
      signal.signal.throwIfAborted()
      const id = task.kind === 'portrait' ? await portraits.save(image, task.subject) : undefined
      await store.complete(task, image, id)
    } catch (error) {
      // 租约失效时由下一位处理者依据原提交记录恢复，不能覆盖它的状态或释放认领。
      if (signal.signal.aborted) return
      const code = error instanceof ApiError ? error.code : 'internal_error'
      const releasePortrait = !mayHaveSubmitted || safeGridErrors.has(code)
      const saved = await store.fail(task, code, releasePortrait)
      if (saved) console.warn(JSON.stringify({ event: 'studio.task.failed', request_id: task.requestId, code }))
    } finally {
      active = false
      clearTimeout(heartbeat)
    }
  }

  function schedule(delay: number) {
    clearTimeout(timer)
    timer = setTimeout(() => void runNext(), delay)
    timer.unref()
  }

  async function runNext() {
    if (running) return
    running = true
    let delay = idleMs
    try {
      const task = await store.take()
      degraded = false
      if (task) {
        delay = 0
        if (task !== 'skip') await execute(task)
      }
    } catch {
      delay = idleMs
      // Redis 连接串、任务 ID 和图片不得写入日志。
      if (!degraded) console.warn(JSON.stringify({ event: 'studio.task.worker_unavailable' }))
      degraded = true
    } finally {
      running = false
      schedule(delay)
    }
  }

  return { wake: () => { if (!running) schedule(0) } }
}
