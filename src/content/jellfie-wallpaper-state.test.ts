import { expect, it, vi } from 'vitest'
import { strFromU8, unzipSync } from 'fflate'
import { buildWallpaperDownload, captureWallpaper, wallpaperReadiness } from './jellfie-wallpaper-state'

it('只允许完成作品导出；识别关闭或失败后仍可导出普通拉伸', () => {
  const photo = { analyzing: true, sticker: { image: {} as HTMLCanvasElement, landmarks: null } }
  const state = { ready: true, busy: false, exporting: false, expression: true, photo }
  expect(wallpaperReadiness(state)).toBe('recognizing')
  expect(wallpaperReadiness({ ...state, expression: false })).toBe('ready')
  expect(wallpaperReadiness({ ...state, photo: { ...photo, analyzing: false } })).toBe('ready')
  expect(wallpaperReadiness({ ...state, busy: true })).toBe('processing')
  expect(wallpaperReadiness({ ...state, exporting: true })).toBe('exporting')
  expect(wallpaperReadiness({ ...state, ready: false })).toBe('unavailable')
  expect(wallpaperReadiness({ ...state, photo: null })).toBe('unavailable')
})

it('PNG异步转换期间换图和改设置不会混入已经捕获的作品', async () => {
  let encode!: BlobCallback
  const image = { toBlob: (callback: BlobCallback) => { encode = callback } } as HTMLCanvasElement
  const points = [{ x: 0.3, y: 0.4 }]
  const state: Parameters<typeof captureWallpaper>[0] = { ready: true, busy: false, exporting: false, expression: true, photo: { sticker: { image, landmarks: points } } }
  const options: Parameters<typeof captureWallpaper>[1] = {
    host: 'lively' as const, locale: 'zh' as const, brand: 'Jellfie', guide: '导入Lively',
    settings: { background: '#abc123', softness: 65, reactions: false, hitStyle: 'light', punchEnabled: false, words: { ouch: '痛', angry: '轻点' }, messages: { image: '图片', webgl: '绘图', startup: '启动' } },
  }
  const snapshot = captureWallpaper(state, options)
  if (!snapshot) throw new Error('Expected completed wallpaper')
  vi.stubGlobal('fetch', vi.fn(async () => new Response('offline-runtime')))
  try {
    const download = buildWallpaperDownload(snapshot)
    state.photo!.sticker = { image: {} as HTMLCanvasElement, landmarks: null }
    points[0].x = 0.9; options.settings.softness = 10; options.settings.words.ouch = '改了'
    options.settings.hitStyle = 'comic'
    options.settings.punchEnabled = true
    state.expression = false
    encode(new Blob(['captured-portrait']))
    const files = unzipSync(await download)
    expect(fetch).toHaveBeenCalledWith('/jellfie/wallpaper-runtime.js?v=dev')
    expect(strFromU8(files['portrait.png'])).toBe('captured-portrait')
    const html = strFromU8(files['index.html'])
    const settings = JSON.parse(html.match(/window.jellfieWallpaper=(.*?);<\/script>/)![1])
    expect(settings).toMatchObject({ landmarks: [{ x: 0.3, y: 0.4 }], softness: 65, expression: true, hitStyle: 'light', punchEnabled: false, words: { ouch: '痛' } })
    expect(strFromU8(files['README.txt'])).toBe('导入Lively')
    expect(captureWallpaper({ ...state, busy: true }, options)).toBeNull()
  } finally { vi.unstubAllGlobals() }
})

it('转换或资源下载失败保留作品，可再次导出且HTTP失败不会打成成功包', async () => {
  let failPng = true
  const image = { toBlob: (done: BlobCallback) => done(failPng ? null : new Blob(['portrait'])) } as HTMLCanvasElement
  const state = { ready: true, busy: false, exporting: false, expression: true, photo: { sticker: { image, landmarks: null } } }
  const snapshot = captureWallpaper(state, {
    host: 'wallpaper-engine', locale: 'en', brand: 'Jellfie', guide: 'Import index.html',
    settings: { background: '#fff', softness: 65, reactions: true, hitStyle: 'comic', punchEnabled: true, words: { ouch: 'Ouch', angry: 'Hey' }, messages: { image: 'image', webgl: 'webgl', startup: 'startup' } },
  })
  if (!snapshot) throw new Error('Expected no-face wallpaper')
  const request = vi.fn().mockResolvedValueOnce(new Response('', { status: 503 })).mockResolvedValueOnce(new Response('runtime'))
  vi.stubGlobal('fetch', request)
  try {
    await expect(buildWallpaperDownload(snapshot)).rejects.toThrow('PNG encoding')
    expect(request).not.toHaveBeenCalled()
    failPng = false
    await expect(buildWallpaperDownload(snapshot)).rejects.toThrow('503')
    expect(unzipSync(await buildWallpaperDownload(snapshot))['index.html']).toBeDefined()
    expect(state.photo.sticker.image).toBe(image)
  } finally { vi.unstubAllGlobals() }
})
