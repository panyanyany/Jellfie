import { createWallpaperZip, type WallpaperExportInput, type WallpaperSettings } from './jellfie-wallpaper-export'
import { jellfieAsset } from './jellfie-asset'

type ExportState = {
  ready: boolean
  busy: boolean
  exporting: boolean
  expression: boolean
  photo: { analyzing?: boolean; expressionAtlas?: HTMLImageElement; sticker: { image: HTMLCanvasElement; landmarks: WallpaperSettings['landmarks'] } } | null
}

/** 识别失败或用户关闭表情后允许普通拉伸；不把 undefined 坐标当成永久忙碌。 */
export function wallpaperReadiness(state: ExportState) {
  if (state.exporting) return 'exporting'
  if (state.busy) return 'processing'
  if (!state.ready || !state.photo) return 'unavailable'
  if (state.expression && state.photo.analyzing) return 'recognizing'
  return 'ready'
}

type ExportOptions = Omit<WallpaperExportInput, 'portrait' | 'expressionAtlas' | 'runtime' | 'settings'> & {
  settings: Omit<WallpaperSettings, 'landmarks' | 'expression'>
}

/** 在第一次 await 前固定贴纸引用与数据；不能从正在形变的 WebGL 画布取图。 */
export function captureWallpaper(state: ExportState, options: ExportOptions) {
  if (wallpaperReadiness(state) !== 'ready' || !state.photo) return null
  return {
    ...options, image: state.photo.sticker.image, atlas: state.photo.expressionAtlas,
    settings: {
      ...options.settings, expression: state.expression,
      landmarks: state.photo.sticker.landmarks?.map(({ x, y }) => ({ x, y })) ?? null,
      words: { ...options.settings.words }, messages: { ...options.settings.messages },
    },
  }
}

/** 只读取捕获的作品，同源获取运行脚本；异常由页面展示并保留原始堆栈。 */
export async function buildWallpaperDownload(snapshot: NonNullable<ReturnType<typeof captureWallpaper>>) {
  // 图集与平静帧都从已加载图像编码，下载时不读取成品的 Blob URL。
  const encode = (canvas: HTMLCanvasElement) => new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('Wallpaper PNG encoding failed')), 'image/png')
  }).then(async blob => new Uint8Array(await blob.arrayBuffer()))
  const atlas = snapshot.atlas
  let atlasCanvas: HTMLCanvasElement | undefined
  if (atlas) {
    const canvas = document.createElement('canvas')
    canvas.width = atlas.naturalWidth
    canvas.height = atlas.naturalHeight
    const context = canvas.getContext('2d')
    if (!context) throw new Error('Wallpaper expression canvas is unavailable')
    context.drawImage(atlas, 0, 0)
    atlasCanvas = canvas
  }
  const [portraitBytes, atlasBytes] = await Promise.all([encode(snapshot.image), atlasCanvas ? encode(atlasCanvas) : undefined])
  const response = await fetch(jellfieAsset('wallpaper-runtime.js'))
  if (!response.ok) throw new Error(`Wallpaper runtime request failed: ${response.status}`)
  return createWallpaperZip({
    ...snapshot, portrait: portraitBytes, expressionAtlas: atlasBytes,
    runtime: new Uint8Array(await response.arrayBuffer()),
  })
}
