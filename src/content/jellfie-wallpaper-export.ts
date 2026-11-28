import { strToU8, zipSync } from 'fflate'

export type WallpaperHost = 'lively' | 'wallpaper-engine'
export type RippleRange = 'off' | 'local' | 'face' | 'head'
export type ReleaseBounce = 'soft' | 'bouncy' | 'extreme'

export type WallpaperSettings = {
  landmarks: { x: number; y: number }[] | null
  background: string
  softness: number
  /** 新作品保存独立牵动范围；缺失时保留旧作品的软弹语义。 */
  dragRange?: number
  /** 缺失时保持旧壁纸手感，各波纹范围独立保存。 */
  /** 新作品保存击打波纹幅度；旧字段只在离线入口兼容读取。 */
  hitRippleAmplitude?: 'off' | 'low' | 'normal' | 'high' | 'stronger' | 'max'
  /** 新作品保存松手回弹三档；旧松手余震范围只在离线入口兼容读取。 */
  releaseBounce?: ReleaseBounce
  releaseRippleRange?: RippleRange
  expression: boolean
  reactions: boolean
  /** 新作品保存眼神跟随开关；旧配置缺失时默认关闭以保留原行为。 */
  eyeTracking?: boolean
  hitStyle: 'light' | 'comic' | 'bouncy'
  punchEnabled: boolean
  /** 新作品保存互动音效开关；旧配置缺失时默认开启以保持兼容。 */
  sound?: boolean
  words: { ouch: string; angry: string; hitWords?: readonly string[] }
  messages: { image: string; webgl: string; startup: string }
}

export type WallpaperExportInput = {
  host: WallpaperHost
  locale: 'en' | 'zh'
  brand: string
  portrait: Uint8Array
  expressionAtlas?: Uint8Array
  runtime: Uint8Array
  settings: WallpaperSettings
  guide: string
}

// 文案只作为文本进入 HTML，不能让标题或错误提示改变离线入口结构。
function escapeHtml(text: string) {
  return text.replace(/[&<>"']/g, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[character]!)
}

// 内嵌处理后的 PNG，避免 file:// 图片在 Chromium 中污染读取像素的画布。
function portraitDataUrl(portrait: Uint8Array) {
  let binary = ''
  for (let offset = 0; offset < portrait.length; offset += 32768) {
    binary += String.fromCharCode(...portrait.subarray(offset, offset + 32768))
  }
  return `data:image/png;base64,${btoa(binary)}`
}

// 仅打包调用方捕获的完成作品；不访问网页状态，也不携带原图、模型或瞬时形变。
export function createWallpaperZip(input: WallpaperExportInput): Uint8Array {
  // 错误示范：把空资源照常压成 ZIP，会让下载成功掩盖构建或图片转换失败。
  if (!input.portrait.length) throw new Error('Wallpaper portrait is empty')
  if (!input.runtime.length) throw new Error('Wallpaper runtime is empty')
  if (input.expressionAtlas && !input.expressionAtlas.length) throw new Error('Wallpaper expression atlas is empty')
  const expressionAtlas = input.expressionAtlas ? portraitDataUrl(input.expressionAtlas) : undefined
  const config = JSON.stringify({ ...input.settings, portrait: portraitDataUrl(input.portrait), expressionAtlas })
    .replaceAll('<', '\\u003c').replaceAll('\u2028', '\\u2028').replaceAll('\u2029', '\\u2029')
  const html = `<!doctype html>
<html lang="${input.locale}">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(input.brand)}</title>
<style>html,body{margin:0;width:100%;height:100%;overflow:hidden;font-family:system-ui,sans-serif}#wallpaper{display:block;width:100%;height:100%;touch-action:none}#wallpaper-error{position:fixed;inset:1rem auto auto 1rem;max-width:calc(100% - 4rem);padding:1rem;border-radius:.5rem;background:#fff;color:#222;z-index:1}</style></head>
<body><canvas id="wallpaper"></canvas>
<div id="wallpaper-error" role="alert">${escapeHtml(input.settings.messages.startup)}</div>
<script>window.jellfieWallpaper=${config};</script>
<script src="wallpaper-runtime.js"></script></body></html>`
  const files = {
    'index.html': strToU8(html),
    'wallpaper-runtime.js': input.runtime,
    'portrait.png': input.portrait,
    'README.txt': strToU8(input.guide),
  }
  if (input.expressionAtlas) Object.assign(files, { 'expressions.png': input.expressionAtlas })
  if (input.host === 'lively') Object.assign(files, {
    'LivelyInfo.json': strToU8(JSON.stringify({
      Title: input.brand, Type: 1, FileName: 'index.html', IsAbsolutePath: false,
      Arguments: '--pause-event true', Thumbnail: 'portrait.png',
    }, null, 2)),
  })
  return zipSync(files)
}
