import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import { defApiRequestTooLarge, requestDefApiImage } from '../../src/server/studio-defapi'
import { createStudioDiagnostics } from '../../src/server/studio-diagnostics'
import { generateStudioPreview, readStudioPreviewFile, readStudioPreviewSubmission, studioPreviewImageKind, studioPreviewSubject, studioRelays, studioRelaysFromEnvironment } from '../../src/server/studio-image-relay'

const sample = readFileSync('public/jellfie/studio-demo-grid.jpg')
const photo = new File([new Uint8Array(sample)], 'local.jpg', { type: 'image/jpeg' })
const first = 'https://first.example/v1/images/edits'
const second = 'https://second.example/v1/images/edits'
const relays = studioRelays(JSON.stringify([{ endpoint: first, key: 'one' }, { endpoint: second, key: 'two' }]))
const signal = () => new AbortController().signal

describe('Node 编号中转配置', () => {
  it('按编号拼接编辑接口、接受尾斜杠，并优先使用编号配置', () => {
    const result = studioRelaysFromEnvironment({
      STUDIO_IMAGE_RELAY_3_BASE_URL: 'https://second.example/api/v1/',
      STUDIO_IMAGE_RELAY_3_KEY: 'second-key',
      STUDIO_IMAGE_RELAY_3_MODEL: 'gpt-image-test',
      STUDIO_IMAGE_RELAY_1_BASE_URL: 'https://first.example/v1',
      STUDIO_IMAGE_RELAY_1_KEY: 'first-key',
      STUDIO_IMAGE_RELAYS: 'ignored legacy config',
    })
    expect(result).toEqual([
      { endpoint: first, key: 'first-key', model: 'gpt-image-2' },
      { endpoint: 'https://second.example/api/v1/images/edits', key: 'second-key', model: 'gpt-image-test' },
    ])
  })

  it('只在未填写编号配置时读取旧 JSON', () => {
    expect(studioRelaysFromEnvironment({
      STUDIO_IMAGE_RELAY_1_BASE_URL: '',
      STUDIO_IMAGE_RELAY_1_KEY: '',
      STUDIO_IMAGE_RELAYS: JSON.stringify([{ endpoint: first, key: 'old-key', resultHost: 'cdn.example' }]),
    })).toEqual([{ endpoint: first, key: 'old-key', model: 'gpt-image-2', resultHost: 'cdn.example' }])
  })

  it.each([
    [{ STUDIO_IMAGE_RELAY_2_KEY: 'do-not-leak' }, 'Missing STUDIO_IMAGE_RELAY_2_BASE_URL'],
    [{ STUDIO_IMAGE_RELAY_2_BASE_URL: 'https://first.example/v1' }, 'Missing STUDIO_IMAGE_RELAY_2_KEY'],
    [{ STUDIO_IMAGE_RELAY_2_BASE_URL: 'https://hidden:secret@first.example/v1', STUDIO_IMAGE_RELAY_2_KEY: 'do-not-leak' }, 'Invalid STUDIO_IMAGE_RELAY_2_BASE_URL'],
  ])('报告缺失或无效的变量名，不暴露配置值', (env, message) => {
    expect(() => studioRelaysFromEnvironment(env)).toThrow(expect.objectContaining({ message, code: 'studio_unavailable' }))
  })
})

describe('即时四格创作中转', () => {
  it('按候选顺序发送照片，明确限流最多重试两次', async () => {
    const send = vi.fn<typeof fetch>().mockImplementation(async input => input === first
      ? new Response(null, { status: 429 })
      : Response.json({ data: [{ b64_json: sample.toString('base64') }] }))
    const result = await generateStudioPreview(photo, relays, signal(), send)
    expect(result.type).toBe('image/jpeg')
    expect(Buffer.from(await result.arrayBuffer())).toEqual(sample)
    expect(send.mock.calls.map(([target]) => target)).toEqual([first, first, first, second])
    const request = send.mock.calls[0][1]!
    const payload = request.body as FormData
    expect(payload.get('model')).toBe('gpt-image-2')
    expect(payload.get('image')).toBeInstanceOf(File)
    expect(request.redirect).toBe('error')
  })

  it('为每格发送具体的五官动作，并限制画面只出现头部', async () => {
    const send = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ data: [{ b64_json: sample.toString('base64') }] }))
    await generateStudioPreview(photo, relays, signal(), send)
    const prompt = String((send.mock.calls[0][1]?.body as FormData).get('prompt'))
    expect(prompt).toMatch(/Top left: calm\..*eyebrows relaxed/)
    expect(prompt).toMatch(/Top right: panic\..*eyes very wide.*facial muscles/)
    expect(prompt).toMatch(/Bottom left: wince\..*Squeeze both eyes shut/)
    expect(prompt).toMatch(/Bottom right: surprise\..*small round O/)
    expect(prompt).toContain('one isolated, front-facing head per tile')
    expect(prompt).toContain('No hands, fingers, arms, paws')
  })

  it('单张头像要求高清质量，第二步用所选头像原始字节生成四格', async () => {
    const portrait = readFileSync('public/jellfie/demo.png')
    const approved = studioRelays(JSON.stringify([{ endpoint: first, key: 'one', resultHost: 'cdn.example' }]))
    const imageUrl = 'https://cdn.example/result'
    const send = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ data: [{ url: imageUrl }] }))
      .mockResolvedValueOnce(new Response(new Uint8Array(portrait)))
      .mockResolvedValueOnce(Response.json({ data: [{ url: imageUrl }] }))
      .mockResolvedValueOnce(new Response(new Uint8Array(sample)))
    const draft = await generateStudioPreview(photo, approved, signal(), send, studioPreviewImageKind('portrait'))
    const firstRequest = send.mock.calls[0][1]?.body as FormData
    expect(firstRequest.get('prompt')).toContain('Extract and isolate the single existing head')
    expect(firstRequest.get('prompt')).toContain('original expression, gaze')
    expect(firstRequest.get('prompt')).toContain('plain light warm gray background')
    expect(firstRequest.get('prompt')).toContain('Do not beautify, retouch, smooth skin')
    expect(firstRequest.get('size')).toBe('1024x1024')
    expect(firstRequest.get('quality')).toBe('high')
    const selected = new File([draft], 'approved.png', { type: draft.type })
    await generateStudioPreview(selected, approved, signal(), send, studioPreviewImageKind('grid'))
    const secondRequest = send.mock.calls[2][1]?.body as FormData
    expect(secondRequest.get('prompt')).toContain('four equal square tiles')
    expect(Buffer.from(await (secondRequest.get('image') as File).arrayBuffer()).equals(portrait)).toBe(true)
    expect(studioPreviewImageKind(undefined)).toBe('grid')
    expect(() => studioPreviewImageKind('unknown')).toThrow()

    // 单张头像低于 1024px 时应以 portrait 专属错误码拒绝，不误报 studio_invalid_grid。
    const small = readFileSync('public/jellfie/demo-cat.png')
    const rejectSmall = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json({ data: [{ b64_json: small.toString('base64') }] }))
    await expect(generateStudioPreview(photo, relays, signal(), rejectSmall, 'portrait')).rejects.toMatchObject({ code: 'studio_invalid_portrait' })
    expect(rejectSmall).toHaveBeenCalledTimes(1)
  })

  it('拒绝不明受理、用户拒绝和非四格结果，不盲目重发', async () => {
    const cases = [
      [new Response(null, { status: 504 }), 'studio_generation_uncertain'],
      [new Response(null, { status: 408 }), 'studio_generation_uncertain'],
      [new Response(null, { status: 499 }), 'studio_generation_uncertain'],
      [new Response(null, { status: 400 }), 'studio_generation_rejected'],
      [Response.json({ data: [{ url: 'https://untrusted.example/image' }] }), 'studio_invalid_grid'],
    ] as const
    for (const [response, code] of cases) {
      const send = vi.fn<typeof fetch>().mockResolvedValue(response)
      await expect(generateStudioPreview(photo, relays, signal(), send)).rejects.toMatchObject({ code })
      expect(send).toHaveBeenCalledTimes(1)
    }
  })

  it('猫咪两步保留同一猫的耳朵、胡须和毛色，并沿用四格动作顺序', async () => {
    const catAtlas = readFileSync('public/jellfie/demo-cat-atlas.png')
    const send = vi.fn<typeof fetch>().mockImplementation(async () =>
      Response.json({ data: [{ b64_json: catAtlas.toString('base64') }] }))
    const subject = studioPreviewSubject('cat')
    await generateStudioPreview(photo, relays, signal(), send, 'portrait', subject)
    await generateStudioPreview(photo, relays, signal(), send, 'grid', subject)
    const [extraction, expressions] = send.mock.calls.map(([, init]) => (init?.body as FormData).get('prompt'))
    expect(extraction).toMatch(/cat.*ears.*whiskers.*fur/s)
    expect(expressions).toMatch(/Top left: calm.*Top right: stretch.*Bottom left: impact.*Bottom right: rebound/s)
    expect(expressions).toContain('ear tips and whisker outlines')
  })

  it('缺省主体兼容人像，未支持的主体视为错误参数', () => {
    expect(studioPreviewSubject(undefined)).toBe('face')
    expect(() => studioPreviewSubject('dog')).toThrow()
    expect(() => studioPreviewSubject('')).toThrow()
  })

  it('仅下载配置指定的 HTTPS 图片域名且不传中转密钥', async () => {
    const approved = studioRelays(JSON.stringify([{ endpoint: first, key: 'one', resultHost: 'cdn.example' }]))
    const file = 'https://cdn.example/result.webp'
    const send = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ data: [{ url: file }] }))
      .mockResolvedValueOnce(new Response(new Uint8Array(sample)))
    await expect(generateStudioPreview(photo, approved, signal(), send)).resolves.toMatchObject({ type: 'image/jpeg' })
    expect((send.mock.calls[0][1]?.body as FormData).get('response_format')).toBe('url')
    expect(send.mock.calls[1].map((value, index) => index === 0 ? String(value) : value)).toEqual([
      file, { redirect: 'error', signal: expect.any(AbortSignal), credentials: 'omit' },
    ])
    const blocked = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ data: [{ url: 'https://other.example/result.webp' }] }))
    await expect(generateStudioPreview(photo, approved, signal(), blocked)).rejects.toMatchObject({ code: 'studio_invalid_grid' })
    expect(blocked).toHaveBeenCalledTimes(1)
  })

  it('VPS 未配置结果域名时用宿主下载图片，失败不再提交生图', async () => {
    const imageUrl = 'http://external-cdn.example/result'
    const send = vi.fn<typeof fetch>().mockImplementation(async () =>
      Response.json({ data: [{ b64_json: '  ', url: imageUrl }] }))
    const download = vi.fn()
      .mockResolvedValueOnce(new Uint8Array(sample))
      .mockResolvedValueOnce(new TextEncoder().encode('not an image'))
    await expect(generateStudioPreview(photo, relays, signal(), send, 'grid', 'face', download))
      .resolves.toMatchObject({ type: 'image/jpeg' })
    expect(download).toHaveBeenCalledWith(new URL(imageUrl), expect.any(AbortSignal), 10 * 1024 * 1024, expect.any(Object))
    expect((send.mock.calls[0][1]?.body as FormData).get('response_format')).toBeNull()
    await expect(generateStudioPreview(photo, relays, signal(), send, 'grid', 'face', download))
      .rejects.toMatchObject({ code: 'studio_invalid_grid' })
    expect(send).toHaveBeenCalledTimes(2)
  })

  it('VPS 收到有效 Base64 时不下载同时返回的 URL', async () => {
    const send = vi.fn<typeof fetch>().mockResolvedValue(Response.json({
      data: [{ b64_json: sample.toString('base64'), url: 'https://cdn.example/result' }],
    }))
    const download = vi.fn()
    await generateStudioPreview(photo, relays, signal(), send, 'grid', 'face', download)
    expect(download).not.toHaveBeenCalled()
  })

  it('只读取 multipart 的有效图片，并移除原始文件名与同步提取 Turnstile 票据', async () => {
    const body = new FormData()
    body.set('file', photo)
    body.set('turnstileToken', '  ts-token-123  ')
    const request = new Request('http://localhost/api/portrait-preview', { method: 'POST', body })
    const submission = await readStudioPreviewSubmission(request)
    expect(submission.file.name).toBe('reference.jpg')
    expect(submission.file.size).toBe(photo.size)
    expect(submission.turnstileToken).toBe('ts-token-123')

    const bodyNoToken = new FormData()
    bodyNoToken.set('file', photo)
    const safe = await readStudioPreviewFile(new Request('http://localhost/api/portrait-preview', { method: 'POST', body: bodyNoToken }))
    expect(safe.name).toBe('reference.jpg')
    expect(() => studioRelays(JSON.stringify([{ endpoint: 'http://bad.example/images/edits', key: 'secret-test' }]))).toThrow()
  })
})

describe('DefAPI GPT-Image-2', () => {
  const submit = 'https://api.defapi.org/api/gpt-image/gen'
  const query = 'https://api.defapi.org/api/task/query?task_id=task-test'
  const imageUrl = 'https://result.example/generated.png'
  const configured = studioRelaysFromEnvironment({
    STUDIO_IMAGE_RELAY_1_BASE_URL: 'https://first.example/v1',
    STUDIO_IMAGE_RELAY_1_KEY: 'first-key',
    STUDIO_IMAGE_RELAY_2_BASE_URL: 'https://api.defapi.org',
    STUDIO_IMAGE_RELAY_2_KEY: 'defapi-test-key',
  })
  const accepted = () => Response.json({ code: 0, data: { task_id: 'task-test' } })
  const status = (status: string) => Response.json({ code: 0, data: { status, result: [{ image: imageUrl }] } })

  it('配置 DefAPI 后优先使用，旧中转仍可作为后备', () => {
    expect(configured).toEqual([
      { endpoint: submit, key: 'defapi-test-key', model: 'openai/gpt-image-2', protocol: 'defapi' },
      { endpoint: first, key: 'first-key', model: 'gpt-image-2' },
    ])
  })

  it.each(['portrait', 'grid'] as const)('提交 %s 一次，以 Data URL 传入图片并轮询同一个任务', async kind => {
    const send = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(accepted())
      .mockResolvedValueOnce(kind === 'portrait'
        ? Response.json({ code: 1, message: 'task not found' }, { status: 404 }) : status('success'))
      .mockResolvedValueOnce(status('success'))
    const output = kind === 'portrait' ? readFileSync('public/jellfie/demo.png') : sample
    const download = vi.fn().mockResolvedValue(new Uint8Array(output))
    const result = await generateStudioPreview(photo, configured, signal(), send, kind, 'face', download)
    const input = send.mock.calls[0]?.[1]
    expect(input?.method).toBe('POST')
    expect(JSON.parse(String(input?.body))).toMatchObject({
      model: 'openai/gpt-image-2', size: '1024x1024',
      prompt: expect.stringContaining(kind === 'portrait' ? 'Extract and isolate' : 'four equal square tiles'),
      images: [`data:image/jpeg;base64,${sample.toString('base64')}`],
      ...(kind === 'portrait' ? { quality: 'high' } : {}),
    })
    expect(send.mock.calls.map(([url]) => String(url))).toEqual(kind === 'portrait' ? [submit, query, query] : [submit, query])
    expect(download).toHaveBeenCalledWith(new URL(imageUrl), expect.any(AbortSignal), 10 * 1024 * 1024, expect.any(Object))
    expect(Buffer.from(await result.arrayBuffer()).equals(output)).toBe(true)
  })

  it('只在明确拒绝受理时切换旧中转', async () => {
    const send = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(null, { status: 401 }))
      .mockResolvedValueOnce(Response.json({ data: [{ b64_json: sample.toString('base64') }] }))
    await generateStudioPreview(photo, configured, signal(), send, 'grid', 'face', vi.fn())
    expect(send.mock.calls.map(([url]) => String(url))).toEqual([submit, first])
  })

  it('明确拒绝后的备选提交拥有独立的 180 秒，超过旧总等待窗口仍可成功', async () => {
    vi.useFakeTimers()
    const timer = vi.spyOn(AbortSignal, 'timeout').mockImplementation(ms => {
      const controller = new AbortController()
      setTimeout(() => controller.abort(new DOMException('timed out', 'TimeoutError')), ms)
      return controller.signal
    })
    try {
      const send = vi.fn<typeof fetch>((url, init) => new Promise((resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(init.signal?.reason), { once: true })
        const response = url === submit ? () => new Response(null, { status: 401 })
          : () => Response.json({ data: [{ b64_json: sample.toString('base64') }] })
        setTimeout(() => resolve(response()), 100_000)
      }))
      const pending = generateStudioPreview(photo, configured, signal(), send, 'grid', 'face', vi.fn())
      const check = expect(pending).resolves.toMatchObject({ type: 'image/jpeg' })
      await vi.advanceTimersByTimeAsync(200_000)
      await check
      expect(send.mock.calls.map(([url]) => String(url))).toEqual([submit, first])
    } finally {
      timer.mockRestore()
      vi.useRealTimers()
    }
  })

  it('用实际 UTF-8 包装和 Base64 长度判定上游 JSON 上限', async () => {
    const prompt = '保留原貌'
    const limit = 10 * 1024 * 1024
    const wrapperBytes = Buffer.byteLength(JSON.stringify({
      model: 'openai/gpt-image-2', prompt, images: ['data:image/jpeg;base64,'], size: '1024x1024', quality: 'high',
    }))
    const largest = 3 * Math.floor((limit - wrapperBytes) / 4)
    const send = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 413 }))
    const submitFile = (size: number) => requestDefApiImage(
      new File([new Uint8Array(size)], 'input.jpg', { type: 'image/jpeg' }),
      prompt, 'portrait', 'test', signal(), send, createStudioDiagnostics(), 1,
    )
    await expect(submitFile(largest)).resolves.toBe(defApiRequestTooLarge)
    await expect(submitFile(largest + 1)).resolves.toBe(defApiRequestTooLarge)
    expect(send).toHaveBeenCalledTimes(1)
    expect(Buffer.byteLength(String(send.mock.calls[0]?.[1]?.body))).toBe(wrapperBytes + 4 * largest / 3)
  })

  it('超限照片交给同步后备，没有后备时返回明确错误', async () => {
    const largePhoto = new File([new Uint8Array(8 * 1024 * 1024)], 'large.jpg', { type: 'image/jpeg' })
    const send = vi.fn<typeof fetch>()
    await expect(generateStudioPreview(largePhoto, configured.slice(0, 1), signal(), send, 'grid', 'face', vi.fn()))
      .rejects.toMatchObject({ code: 'studio_generation_image_too_large', status: 413 })
    expect(send).not.toHaveBeenCalled()
    send.mockResolvedValueOnce(Response.json({ data: [{ b64_json: sample.toString('base64') }] }))
    await generateStudioPreview(largePhoto, configured, signal(), send, 'grid', 'face', vi.fn())
    expect(send.mock.calls.map(([url]) => String(url))).toEqual([first])
  })

  it.each([401, 404])('已受理任务查询返回 %i 时停止且不重新提交', async httpStatus => {
    vi.useFakeTimers()
    try {
      const send = vi.fn<typeof fetch>().mockResolvedValueOnce(accepted())
      if (httpStatus === 404) send.mockResolvedValueOnce(status('in_progress'))
      send.mockResolvedValueOnce(Response.json({ message: 'task not found' }, { status: httpStatus }))
      const generation = generateStudioPreview(photo, configured, signal(), send, 'grid', 'face', vi.fn())
      const check = expect(generation).rejects.toMatchObject({ code: 'studio_generation_uncertain' })
      await vi.advanceTimersByTimeAsync(2000)
      await check
      expect(send.mock.calls.map(([url]) => String(url))).toEqual(httpStatus === 404 ? [submit, query, query] : [submit, query])
    } finally {
      vi.useRealTimers()
    }
  })

  it('查单 400 记录原文摘要并遮盖密钥', async () => {
    const log = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const send = vi.fn<typeof fetch>().mockResolvedValueOnce(accepted())
        .mockResolvedValueOnce(new Response('Oops: Bearer defapi-test-key ' + 'a '.repeat(100), { status: 400 }))
      await expect(generateStudioPreview(photo, configured, signal(), send, 'grid', 'face', vi.fn()))
        .rejects.toMatchObject({ code: 'studio_generation_uncertain' })
      expect(JSON.parse(String(log.mock.calls.at(-1)?.[0]))).toMatchObject({
        stage: 'generation_query', outcome: 'http_error', provider_body_excerpt: expect.stringMatching(/^Oops: \[REDACTED\]/),
      })
      expect(String(log.mock.calls.at(-1)?.[0])).not.toContain('defapi-test-key')
      expect(send).toHaveBeenCalledTimes(2)
    } finally {
      log.mockRestore()
    }
  })

  it.each(['result_unavailable', 'invalid_result'])('记录取图阶段的 %s，且不暴露成品链接', async outcome => {
    const log = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const send = vi.fn<typeof fetch>().mockResolvedValueOnce(accepted()).mockResolvedValueOnce(status('success'))
      const download = outcome === 'result_unavailable'
        ? vi.fn().mockRejectedValue(new Error('network'))
        : vi.fn().mockResolvedValue(new Uint8Array(0))
      await expect(generateStudioPreview(photo, configured, signal(), send, 'grid', 'face', download))
        .rejects.toMatchObject({ code: 'studio_invalid_grid' })
      expect(JSON.parse(String(log.mock.calls.at(-1)?.[0]))).toMatchObject({
        stage: 'generation_result', outcome, 'server.address': 'api.defapi.org',
      })
      expect(String(log.mock.calls.at(-1)?.[0])).not.toContain(imageUrl)
      expect(send).toHaveBeenCalledTimes(2)
    } finally {
      log.mockRestore()
    }
  })

  it('提交结果不明确、任务失败或取图失败都不会重复提交', async () => {
    const unknown = vi.fn<typeof fetch>().mockResolvedValueOnce(new Response(null, { status: 500 }))
    await expect(generateStudioPreview(photo, configured, signal(), unknown, 'grid', 'face', vi.fn()))
      .rejects.toMatchObject({ code: 'studio_generation_uncertain' })
    expect(unknown.mock.calls.map(([url]) => String(url))).toEqual([submit])
    for (const terminal of ['failed', 'success']) {
      const send = vi.fn<typeof fetch>().mockResolvedValueOnce(accepted()).mockResolvedValueOnce(status(terminal))
      await expect(generateStudioPreview(photo, configured, signal(), send, 'grid', 'face', vi.fn().mockRejectedValue(new Error())))
        .rejects.toMatchObject({ code: terminal === 'failed' ? 'studio_generation_rejected' : 'studio_invalid_grid' })
      expect(send.mock.calls.map(([url]) => String(url))).toEqual([submit, query])
    }
  })

  it('等待中的任务到期后停止查询并保留原有不明确提示', async () => {
    const controller = new AbortController()
    const send = vi.fn<typeof fetch>().mockResolvedValueOnce(accepted()).mockImplementationOnce(async () => {
      controller.abort(new DOMException('Timed out', 'TimeoutError'))
      return status('in_progress')
    })
    await expect(generateStudioPreview(photo, configured, controller.signal, send, 'grid', 'face', vi.fn()))
      .rejects.toMatchObject({ code: 'studio_generation_uncertain' })
    expect(send.mock.calls.map(([url]) => String(url))).toEqual([submit, query])
  })

  it('恢复已有任务只查询同一编号，并使用原期限剩余的时间', async () => {
    vi.useFakeTimers()
    const timer = vi.spyOn(AbortSignal, 'timeout').mockImplementation(ms => {
      const controller = new AbortController()
      setTimeout(() => controller.abort(new DOMException('timed out', 'TimeoutError')), ms)
      return controller.signal
    })
    try {
      const send = vi.fn<typeof fetch>(async (_url, init) => new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(init.signal?.reason), { once: true })
      }))
      const deadlineAt = Date.now() + 250
      const resumed = generateStudioPreview(photo, configured, signal(), send, 'grid', 'face', vi.fn(), undefined, {
        resumeDefApi: { taskId: 'task-test', relayIndex: 0, deadlineAt },
      })
      const check = expect(resumed).rejects.toMatchObject({ code: 'studio_generation_uncertain' })
      await vi.advanceTimersByTimeAsync(249)
      expect(send.mock.calls.map(([url, init]) => [String(url), init?.method ?? 'GET'])).toEqual([[query, 'GET']])
      expect(send.mock.calls[0]?.[1]?.signal?.aborted).toBe(false)
      await vi.advanceTimersByTimeAsync(1)
      await check
      expect(send).toHaveBeenCalledTimes(1)
    } finally {
      timer.mockRestore()
      vi.useRealTimers()
    }
  })

  it('已过期任务不能继续查单或再次提交', async () => {
    const send = vi.fn<typeof fetch>()
    await expect(generateStudioPreview(photo, configured, signal(), send, 'grid', 'face', vi.fn(), undefined, {
      resumeDefApi: { taskId: 'task-test', relayIndex: 0, deadlineAt: Date.now() - 1 },
    })).rejects.toMatchObject({ code: 'studio_generation_uncertain' })
    expect(send).not.toHaveBeenCalled()
  })
})
