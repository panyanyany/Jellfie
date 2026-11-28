import { strFromU8, unzipSync } from 'fflate'
import { describe, expect, it } from 'vitest'
import { createWallpaperZip, type WallpaperExportInput } from './jellfie-wallpaper-export'

const input: WallpaperExportInput = {
  host: 'lively', locale: 'zh', brand: 'Jellfie',
  portrait: Uint8Array.of(137, 80, 78, 71),
  runtime: new TextEncoder().encode('window.offlineRuntime = true;'),
  guide: '将 ZIP 拖入 Lively。断网后仍可拖动人像。',
  settings: {
    landmarks: [{ x: 0.3, y: 0.4 }], background: 'rgb(240, 220, 210)',
    softness: 0.7, expression: true, reactions: false, hitStyle: 'comic', punchEnabled: true,
    words: { ouch: '痛！', angry: '轻一点！' },
    messages: { image: '图片无法加载', webgl: '图形无法初始化', startup: '壁纸无法启动' },
  },
}

describe('离线壁纸作品', () => {
  it.each(['light', 'comic', 'bouncy'] as const)('生成可独立解压的 Lively 网页包，保留 %s 档和本地导入说明', hitStyle => {
    const files = unzipSync(createWallpaperZip({ ...input, settings: { ...input.settings, hitStyle } }))
    expect(Object.keys(files).sort()).toEqual([
      'LivelyInfo.json', 'README.txt', 'index.html', 'portrait.png', 'wallpaper-runtime.js',
    ])
    expect(files['portrait.png']).toEqual(input.portrait)
    expect(files['wallpaper-runtime.js']).toEqual(input.runtime)
    expect(strFromU8(files['README.txt'])).toBe(input.guide)
    expect(JSON.parse(strFromU8(files['LivelyInfo.json']))).toMatchObject({
      Title: input.brand, Type: 1, FileName: 'index.html', IsAbsolutePath: false,
      Arguments: '--pause-event true', Thumbnail: 'portrait.png',
    })
    const html = strFromU8(files['index.html'])
    expect(html).toContain('<html lang="zh">')
    expect(html).toContain('<canvas id="wallpaper">')
    expect(html).toContain('id="wallpaper-error" role="alert"')
    expect(html).toContain('<script src="wallpaper-runtime.js"></script>')
    const config = JSON.parse(html.match(/window\.jellfieWallpaper=(.*);<\/script>/)![1])
    expect(config).toEqual({ ...input.settings, hitStyle, portrait: 'data:image/png;base64,iVBORw==' })
    expect(html).not.toMatch(/https?:\/\/|type="module"|<link|role="alert" hidden/)
  })

  it.each(['lively', 'wallpaper-engine'] as const)('导出 %s 时将四格贴图嵌入离线作品', host => {
    const expressionAtlas = Uint8Array.of(1, 2, 3)
    const files = unzipSync(createWallpaperZip({ ...input, host, expressionAtlas }))
    expect(files['expressions.png']).toEqual(expressionAtlas)
    expect(strFromU8(files['index.html'])).toContain('"expressionAtlas":"data:image/png;base64,AQID"')
    expect(() => createWallpaperZip({ ...input, host, expressionAtlas: new Uint8Array() })).toThrow('expression atlas')
  })

  it('Wallpaper Engine 包保留独立目录入口和专用说明，让编辑器生成宿主项目', () => {
    const guide = 'Extract into its own folder, then drag index.html into Create Wallpaper.'
    const files = unzipSync(createWallpaperZip({
      ...input, host: 'wallpaper-engine', locale: 'en', guide,
      settings: { ...input.settings, landmarks: null, expression: false, hitStyle: 'light' },
    }))
    expect(Object.keys(files).sort()).toEqual([
      'README.txt', 'index.html', 'portrait.png', 'wallpaper-runtime.js',
    ])
    expect(strFromU8(files['README.txt'])).toBe(guide)
    const html = strFromU8(files['index.html'])
    expect(html).toContain('<html lang="en">')
    const config = JSON.parse(html.match(/window\.jellfieWallpaper=(.*);<\/script>/)![1])
    expect(config.landmarks).toBeNull()
    expect(config.expression).toBe(false)
    expect(config.reactions).toBe(false)
    expect(config.hitStyle).toBe('light')
  })

  it.each([0, 65, 100])('分别保存捏动范围 %s%% 和原有软弹参数', dragRange => {
    const files = unzipSync(createWallpaperZip({ ...input, settings: { ...input.settings, softness: 65, dragRange } }))
    const config = JSON.parse(strFromU8(files['index.html']).match(/window\.jellfieWallpaper=(.*);<\/script>/)![1])
    expect(config.dragRange).toBe(dragRange)
    expect(config.softness).toBe(65)
  })

  it.each(['portrait', 'runtime'] as const)('拒绝缺失的 %s，避免下载无法运行的成功作品', (resource) => {
    expect(() => createWallpaperZip({ ...input, [resource]: new Uint8Array() }))
      .toThrow(new RegExp(resource))
  })

  it('标题、提示和配置里的 HTML 字符仅作为文本，不能截断离线脚本', () => {
    const payload = '</script><script>alert("portrait")</script>\u2028\u2029'
    const settings = {
      ...input.settings, words: { ...input.settings.words, ouch: payload },
      messages: { ...input.settings.messages, startup: payload },
    }
    const files = unzipSync(createWallpaperZip({ ...input, brand: payload, settings }))
    const html = strFromU8(files['index.html'])
    expect(html.match(/<script/g)).toHaveLength(2)
    expect(html).toContain('&lt;/script&gt;')
    const config = JSON.parse(html.match(/window\.jellfieWallpaper=(.*);<\/script>/)![1])
    expect(config.words.ouch).toBe(payload)
    expect(config.messages.startup).toBe(payload)
  })
})
