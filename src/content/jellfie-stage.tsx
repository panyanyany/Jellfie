import { useEffect, useId, useRef, useState } from 'react'
import { Check, Download, Hand, RotateCcw, Smartphone, Volume2, VolumeX, X } from 'lucide-react'
import { site } from '#/config/site'
import { useLocale } from '#/lib/i18n'
import { jellfieEn, jellfieZh } from './jellfie-copy'
import { buildWallpaperDownload, captureWallpaper, wallpaperReadiness } from './jellfie-wallpaper-state'
import type { ReleaseBounce, WallpaperHost, WallpaperSettings } from './jellfie-wallpaper-export'
import { jellfieAsset } from './jellfie-asset'
import { JellfieSettings, RangeOptions } from './jellfie-settings'
import { studioCalmFrame, type PortraitLandmark } from './jellfie-studio-portrait'

type Landmark = PortraitLandmark
type Sticker = { image: HTMLCanvasElement; landmarks: Landmark[] | null }
export type JellfiePortrait = {
  src: string
  label: string
  subject: 'face' | 'pet'
  landmarks?: Landmark[] | (() => Promise<Landmark[]>) | null
  /** 已排版的成品贴图与坐标直接送入网格，不再裁切缩放。 */
  prepared?: boolean
  /** 四格成品同时提供平静帧，src 可与其相同。 */
  expressionAtlas?: string
}
type Jelly = {
  setImage: (image: HTMLCanvasElement, landmarks: Landmark[] | null, atlas?: HTMLImageElement) => boolean
  setExpressionEnabled: (enabled: boolean) => void
  setReactionsEnabled: (enabled: boolean) => void
  setEyeTrackingEnabled: (enabled: boolean) => void
  setHitStyle: (style: WallpaperSettings['hitStyle']) => void
  setPunchEnabled: (enabled: boolean) => void
  setSoundEnabled: (enabled: boolean) => void
  setDragRange: (value: number) => void
  setHitRippleAmplitude: (value: NonNullable<WallpaperSettings['hitRippleAmplitude']>) => void
  setReleaseBounce: (value: ReleaseBounce) => void
  setMotion: (x: number, y: number) => void
  setActive: (active: boolean) => void
  reset: () => void
  jiggle: () => void
  destroy: () => void
}
type Images = {
  loadImage: (url: string) => Promise<HTMLImageElement>
  sticker: (source: HTMLImageElement, border: number, landmarks: Landmark[] | null) => Sticker
}
type StageProps = {
  portrait: JellfiePortrait
  allowDownloads?: boolean
  id?: string
  idPrefix?: string
  workspace?: boolean
}
const backdrops = ['peach', 'lilac', 'lime', 'paper']
const releaseBounces = ['soft', 'bouncy', 'extreme'] as const
const hitRippleAmplitudes = ['normal', 'high', 'max'] as const
const pinchRanges = [[0, 'broad'], [100, 'skin']] as const
const borderWidths = [[0, 'none'], [5, 'thin'], [10, 'regular'], [20, 'thick']] as const

/** 作品切换时重建舞台；普通表情与手感操作继续在同一个网格里运行。 */
export function JellfieStage(props: StageProps) {
  return <Playground key={props.portrait.expressionAtlas ?? props.portrait.src} {...props} />
}

/** 一个舞台实例拥有一份画布和运动监听；外部只传作品与下载权限。 */
function Playground({ portrait, allowDownloads = false, id, idPrefix, workspace = false }: StageProps) {
  const locale = useLocale(), c = locale === 'zh' ? jellfieZh : jellfieEn
  const generatedId = useId()
  const prefix = idPrefix ?? generatedId
  const controlId = (name: string) => `${prefix}-${name}`
  const canvas = useRef<HTMLCanvasElement>(null), jelly = useRef<Jelly | null>(null)
  const display = useRef<{ source: HTMLImageElement; expressionAtlas?: HTMLImageElement; landmarks: Landmark[] | null; sticker: Sticker } | null>(null)
  const helpers = useRef<Images | null>(null), motionCleanup = useRef<(() => void) | null>(null)
  const [ready, setReady] = useState(false), [hasLandmarks, setHasLandmarks] = useState(false)
  const [border, setBorder] = useState(10), [dragRange, setDragRange] = useState(100)
  const [backdrop, setBackdrop] = useState('peach'), [motion, setMotion] = useState(false)
  const [status, setStatus] = useState<'ready' | 'saving' | 'saved' | 'motionWaiting'>('ready')
  const [error, setError] = useState<keyof typeof c.errors | null>(null)
  const [expression, setExpression] = useState(true)
  const [reactions, setReactions] = useState(true)
  const [eyeTracking, setEyeTracking] = useState(true)
  const [hitStyle, setHitStyle] = useState<WallpaperSettings['hitStyle']>('comic')
  const [hitRippleAmplitude, setHitRippleAmplitude] = useState<NonNullable<WallpaperSettings['hitRippleAmplitude']>>('high')
  const [releaseBounce, setReleaseBounce] = useState<ReleaseBounce>('bouncy')
  const [punch, setPunch] = useState(false)
  const [sound, setSound] = useState(true)
  const [wallpaperHost, setWallpaperHost] = useState<WallpaperHost>('lively')
  const [wallpaperOpen, setWallpaperOpen] = useState(false)
  const [exporting, setExporting] = useState(false), exportingRef = useRef(false)
  const [wallpaperNotice, setWallpaperNotice] = useState<'saved' | 'error' | null>(null)
  const wallpaperState = wallpaperReadiness({ ready, busy: false, exporting, expression, photo: display.current })

  useEffect(() => {
    let disposed = false
    // 预制图只读取贴图和已准备坐标。即使没有坐标，也不请求抠图或识别模型。
    async function start() {
      let stage: 'startup' | 'webgl' | 'demo' | 'render' = 'startup'
      try {
        const renderUrl = jellfieAsset('renderer.mjs'), imageUrl = jellfieAsset('images.mjs')
        const [renderer, images]: [{ createJelly: (element: HTMLCanvasElement, words: typeof c.reactionWords) => Jelly }, Images] = await Promise.all([import(/* @vite-ignore */ renderUrl), import(/* @vite-ignore */ imageUrl)])
        stage = 'demo'
        const [source, landmarks] = await Promise.all([
          images.loadImage(portrait.expressionAtlas ?? portrait.src),
          typeof portrait.landmarks === 'function' ? portrait.landmarks() : portrait.landmarks ?? null,
        ])
        if (disposed || !canvas.current) return
        helpers.current = images
        stage = 'webgl'
        const instance: Jelly = renderer.createJelly(canvas.current, c.reactionWords)
        jelly.current = instance
        instance.setDragRange(dragRange)
        instance.setHitRippleAmplitude(hitRippleAmplitude)
        instance.setReleaseBounce(releaseBounce)
        instance.setHitStyle(hitStyle)
        instance.setPunchEnabled(punch)
        instance.setSoundEnabled(sound)
        instance.setEyeTrackingEnabled(eyeTracking)
        stage = 'render'
        const sticker = portrait.expressionAtlas ? { image: studioCalmFrame(source), landmarks }
          : portrait.prepared ? preparedSticker(source, landmarks)
          : images.sticker(source, border, landmarks)
        display.current = { source, landmarks, sticker, expressionAtlas: portrait.expressionAtlas ? source : undefined }
        setHasLandmarks(instance.setImage(sticker.image, sticker.landmarks, portrait.expressionAtlas ? source : undefined))
        setReady(true)
      } catch (error) {
        if (!disposed) { console.error(`[Jellfie] Playground ${stage} failed`, error); setError(stage) }
      }
    }
    void start()
    return () => { disposed = true; display.current = null; motionCleanup.current?.(); jelly.current?.destroy(); jelly.current = null }
  }, [])

  /** 调整白边只应用到可重排的预制图；成品表情必须使用统一贴图坐标。 */
  function changeBorder(value: number) {
    const photo = display.current
    if (!photo || !helpers.current) return
    try {
      const sticker = helpers.current.sticker(photo.source, value, photo.landmarks)
      jelly.current?.setImage(sticker.image, sticker.landmarks)
      photo.sticker = sticker
      setBorder(value)
    } catch (error) { console.error('[Jellfie] Updating sticker border failed', error); setError('render') }
  }
  /** 生动反馈独立于基础五官表情，关掉后立即清除动作、装饰和连续捏动计数。 */
  function toggleReactions(enabled: boolean) {
    setReactions(enabled); jelly.current?.setReactionsEnabled(enabled)
  }
  /** 眼神跟随独立于生动反馈，关闭时立即归零视线；换图和复位沿用当前选择。 */
  function toggleEyeTracking(enabled: boolean) {
    setEyeTracking(enabled); jelly.current?.setEyeTrackingEnabled(enabled)
  }
  /** 表现档位不切换手势或触发识别；换图和复位沿用当前选择。 */
  function changeHitStyle(style: WallpaperSettings['hitStyle']) {
    setHitStyle(style); jelly.current?.setHitStyle(style)
  }
  /** 先经用户手势授权，再等待真实传感器事件；没有数据不能显示为已开启。 */
  async function toggleMotion() {
    if (motionCleanup.current) { motionCleanup.current(); setMotion(false); setStatus('ready'); return }
    const instance = jelly.current
    if (!instance) return
    setError(null)
    try {
      if (!('DeviceMotionEvent' in window)) throw new Error('motion')
      const ctor = DeviceMotionEvent as typeof DeviceMotionEvent & { requestPermission?: () => Promise<string> }
      if (ctor.requestPermission && await ctor.requestPermission() !== 'granted') throw new Error('motion')
      if (jelly.current !== instance) return
      setStatus('motionWaiting')
      let received = false, gx = 0, gy = 0
      const handler = (event: DeviceMotionEvent) => {
        const a = event.accelerationIncludingGravity
        if (document.hidden || a?.x == null || a.y == null) return
        if (!received) { received = true; setMotion(true); setStatus('ready'); jelly.current?.setActive(true) }
        gx = gx * 0.9 + a.x * 0.1; gy = gy * 0.9 + a.y * 0.1
        const dx = event.acceleration?.x ?? a.x - gx, dy = event.acceleration?.y ?? a.y - gy
        const angle = (screen.orientation?.angle ?? 0) * Math.PI / 180
        const x = gx * 0.003 - dx * 0.012, y = -gy * 0.003 + dy * 0.012
        jelly.current?.setMotion(x * Math.cos(angle) - y * Math.sin(angle), x * Math.sin(angle) + y * Math.cos(angle))
      }
      const timer = setTimeout(() => { if (!received) { motionCleanup.current?.(); setError('motion'); setStatus('ready') } }, 3500)
      window.addEventListener('devicemotion', handler)
      motionCleanup.current = () => { clearTimeout(timer); window.removeEventListener('devicemotion', handler); jelly.current?.setActive(false); motionCleanup.current = null }
    } catch { setError('motion'); setStatus('ready') }
  }
  /** 保存当前画布的姿态和反馈，离线壁纸从原始贴纸另行打包。 */
  function save() {
    if (!canvas.current) return
    setError(null); setStatus('saving')
    try {
      canvas.current.toBlob(blob => {
        if (!blob) { setError('save'); setStatus('ready'); return }
        const url = URL.createObjectURL(blob), link = document.createElement('a')
        link.href = url; link.download = site.brandName.toLowerCase() + '.png'; link.click()
        setTimeout(() => URL.revokeObjectURL(url), 1000); setStatus('saved')
      }, 'image/png')
    } catch { setError('save'); setStatus('ready') }
  }
  /** 与 PNG 分开导出完成贴纸；点击时固定作品，换图和调参不会改写进行中的下载。 */
  async function saveWallpaper() {
    if (exportingRef.current || !canvas.current) return
    const snapshot = captureWallpaper({ ready, busy: false, exporting: exportingRef.current, expression, photo: display.current }, {
      host: wallpaperHost, locale, brand: site.brandName, guide: c.wallpaper.guides[wallpaperHost],
      settings: {
        background: getComputedStyle(canvas.current.parentElement!).backgroundColor,
        // softness 保留拳击与晃动的原默认参数，不能随捏动范围重新解释。
        softness: 65, dragRange, hitRippleAmplitude, releaseBounce, reactions, eyeTracking, hitStyle, punchEnabled: punch, sound, words: c.reactionWords, messages: c.wallpaper.messages,
      },
    })
    if (!snapshot) return
    // 错误示范：只靠 React 状态禁用按钮，连续点击可在下一次渲染前启动两个打包任务。
    exportingRef.current = true; setExporting(true); setWallpaperNotice(null)
    try {
      const bytes = await buildWallpaperDownload(snapshot)
      const url = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: 'application/zip' }))
      try {
        const link = document.createElement('a')
        link.href = url; link.download = `${snapshot.brand.toLowerCase()}-${snapshot.host}.zip`; link.click()
      } finally { setTimeout(() => URL.revokeObjectURL(url), 1000) }
      setWallpaperNotice('saved')
    } catch (error) {
      console.error('[Jellfie] Wallpaper export failed', error); setWallpaperNotice('error')
    } finally { exportingRef.current = false; setExporting(false) }
  }

  const activePet = portrait.subject === 'pet'
  const landmarkHint = activePet
    ? (hasLandmarks ? c.petEyeReady : c.petEyeNoFace)
    : (hasLandmarks ? c.expressionReady : c.expressionNoFace)
  const wallpaperMessage = wallpaperState !== 'ready' ? c.wallpaper[wallpaperState] : wallpaperNotice ? c.wallpaper[wallpaperNotice] : c.wallpaper.ready
  const wallpaperFeedback = <p id={controlId('wallpaper-status')} className="jf-small jf-wallpaper-feedback"
    role={wallpaperNotice === 'error' ? 'alert' : 'status'} aria-live="polite">
    {!workspace || wallpaperOpen || exporting || wallpaperNotice ? wallpaperMessage : null}
  </p>
  const expressionHint = ready ? (expression ? (portrait.expressionAtlas ? c.expressionAtlas : landmarkHint) : c.expressionOff) : null

  return <div className={workspace ? 'jf-playground jf-workspace-stage' : 'jf jf-playground'} id={workspace ? undefined : id}><link rel="stylesheet" href={jellfieAsset('site.css')} precedence="jellfie" />
    <div className="jf-playfield" id={workspace ? id : undefined}>
      <div className="jf-playground-top"><span><i />{c.live}</span><button onClick={() => jelly.current?.reset()} title={c.reset} aria-label={c.reset} disabled={!ready}><RotateCcw size={18} /></button></div>
      <div className={'jf-stage jf-bg-' + backdrop}>
        <span className="jf-stage-star" aria-hidden>✳</span>
        <span className="jf-stage-caption">{c.arrow}<svg viewBox="0 0 80 60" aria-hidden><path d="M5 8C70 0 62 36 36 44m0 0 15-1m-15 1 6-14" /></svg></span>
        {!ready && (!portrait.expressionAtlas || portrait.src !== portrait.expressionAtlas) && <img className="jf-demo-fallback" src={portrait.src} alt={portrait.label} />}
        <canvas ref={canvas} className={ready ? 'jf-canvas is-ready' : 'jf-canvas'} aria-label={c.stageLabel} />
        <div className="jf-stage-tools">
          <button className="jf-wobble" onClick={() => jelly.current?.jiggle()} disabled={!ready}><Hand size={17} />{c.wobble}</button>
          <button className="jf-punch" aria-label={c.punch} aria-pressed={punch} title={punch ? c.punchOn : c.punchOff} aria-describedby={controlId('hit-hint')} disabled={!ready}
            onClick={() => { const enabled = !punch; setPunch(enabled); jelly.current?.setPunchEnabled(enabled) }}><span aria-hidden>🥊</span></button>
          <button className="jf-punch" aria-label={c.sound} aria-pressed={sound} title={sound ? c.soundOn : c.soundOff} disabled={!ready}
            onClick={() => { const enabled = !sound; setSound(enabled); jelly.current?.setSoundEnabled(enabled) }}>{sound ? <Volume2 size={18} /> : <VolumeX size={18} />}</button>
        </div>
        <span className="jf-face-label">{portrait.label}</span>
      </div>
    </div>
    <div className="jf-editor">
      <div className="jf-editor-heading"><strong>{workspace ? c.playSettings : c.controls}</strong></div>
      <JellfieSettings labels={c.settingsMenus} idPrefix={prefix}
        appearance={<>
          <div className="jf-editor-row">
            <fieldset className="jf-swatches"><legend>{c.background}</legend><div>{backdrops.map((name, i) => <button key={name} className={'jf-bg-' + name} aria-label={c.backgrounds[i]} aria-pressed={backdrop === name} onClick={() => setBackdrop(name)}>{backdrop === name && <Check size={15} />}</button>)}</div></fieldset>
          </div>
          {!portrait.prepared && !portrait.expressionAtlas && <RangeOptions id={controlId('border')} label={c.outline} value={border} options={borderWidths.map(([value, key]) => ({ value, label: c.borderWidths[key] }))} disabled={!ready} onChange={changeBorder} />}
        </>}
        feel={<>
          <RangeOptions id={controlId('drag-range')} label={c.dragRange} value={dragRange} options={pinchRanges.map(([value, key]) => ({ value, label: c.pinchRanges[key] }))} disabled={!ready}
            onChange={value => { setDragRange(value); jelly.current?.setDragRange(value) }} />
          <RangeOptions id={controlId('hit-ripple')} label={c.hitRippleAmplitude} value={hitRippleAmplitude} options={hitRippleAmplitudes.map(value => ({ value, label: c.hitRippleAmplitudes[value] }))} disabled={!ready}
            onChange={value => { setHitRippleAmplitude(value); jelly.current?.setHitRippleAmplitude(value) }} />
          <RangeOptions id={controlId('release-ripple')} label={c.releaseBounce} value={releaseBounce} options={releaseBounces.map(value => ({ value, label: c.releaseBounces[value] }))} disabled={!ready}
            onChange={value => { setReleaseBounce(value); jelly.current?.setReleaseBounce(value) }} />
        </>}
        expression={<>
          <div className="jf-extra"><label><input type="checkbox" checked={expression} disabled={!ready} aria-describedby={controlId('expression-hint')} onChange={event => { setExpression(event.target.checked); jelly.current?.setExpressionEnabled(event.target.checked) }} />{c.expression}</label></div>
          <p id={controlId('expression-hint')} className="jf-small" role="status" aria-live="polite">{expressionHint}</p>
          {!portrait.expressionAtlas && <>
            <div className="jf-extra"><label><input type="checkbox" checked={reactions} disabled={!ready || !expression || activePet} aria-describedby={controlId('reactions-hint')} onChange={event => toggleReactions(event.target.checked)} />{c.reactions}</label></div>
            <p id={controlId('reactions-hint')} className="jf-small" role="status" aria-live="polite">{activePet ? c.petReactionsNote : !expression ? c.reactionsNeedsExpression : reactions ? c.reactionsOn : c.reactionsOff}</p>
          </>}
          <div className="jf-extra"><label><input type="checkbox" checked={eyeTracking} disabled={!ready || !expression} aria-describedby={controlId('eye-tracking-hint')} onChange={event => toggleEyeTracking(event.target.checked)} />{c.eyeTracking}</label></div>
          <p id={controlId('eye-tracking-hint')} className="jf-small" role="status" aria-live="polite">{!expression ? c.eyeTrackingNeedsExpression : eyeTracking ? c.eyeTrackingOn : c.eyeTrackingOff}</p>
        </>}
        hit={<>
          <div className="jf-hit-style">
            <label htmlFor={controlId('hit-style')}>{c.hitStyle}</label>
            <select id={controlId('hit-style')} value={hitStyle} disabled={!ready} aria-describedby={controlId('hit-hint')} onChange={event => changeHitStyle(event.target.value as WallpaperSettings['hitStyle'])}>
              <option value="light">{c.hitStyles.light}</option><option value="comic">{c.hitStyles.comic}</option><option value="bouncy">{c.hitStyles.bouncy}</option>
            </select>
          </div>
          <p id={controlId('hit-hint')} className="jf-small">{c.hitHint}</p>
        </>}
      />
      <div className="jf-actions">
        {!workspace && <button className={motion ? 'jf-secondary is-active' : 'jf-secondary'} onClick={() => void toggleMotion()} disabled={!ready}><Smartphone size={17} />{motion ? c.motionOn : c.motion}</button>}
        {allowDownloads && <button className="jf-save" onClick={save} disabled={!ready}><Download size={17} />{c.save}</button>}
        {workspace && allowDownloads && <button type="button" className="jf-secondary" aria-expanded={wallpaperOpen} aria-controls={controlId('wallpaper-options')}
          onClick={() => setWallpaperOpen(open => !open)}><Download size={17} aria-hidden />{c.wallpaper.shortLabel}</button>}
      </div>
      {allowDownloads && <>
        <p className="jf-small">{c.saveHint}</p>
        <div className="jf-wallpaper" id={controlId('wallpaper-options')} aria-label={c.wallpaper.label} hidden={workspace && !wallpaperOpen}>
          <label htmlFor={controlId('wallpaper-host')}>{c.wallpaper.software}</label>
          <select id={controlId('wallpaper-host')} value={wallpaperHost} disabled={exporting} onChange={event => setWallpaperHost(event.target.value === 'lively' ? 'lively' : 'wallpaper-engine')}>
            <option value="lively">{c.wallpaper.hosts.lively}</option><option value="wallpaper-engine">{c.wallpaper.hosts['wallpaper-engine']}</option>
          </select>
          <button id={controlId('wallpaper-download')} onClick={() => void saveWallpaper()} disabled={wallpaperState !== 'ready'} aria-describedby={controlId('wallpaper-status')}><Download size={17} />{exporting ? c.wallpaper.exporting : c.wallpaper.download}</button>
          {!workspace && wallpaperFeedback}
          {wallpaperState === 'ready' && !display.current?.sticker.landmarks && <p className="jf-small">{c.wallpaper.noFace}</p>}
          <p className="jf-small jf-wallpaper-guide">{c.wallpaper.guides[wallpaperHost].split('\n')[0]}</p>
          <p className="jf-small">{c.wallpaper.pending}</p>
        </div>
        {workspace && wallpaperFeedback}
      </>}
      {workspace && <button type="button" className={motion ? 'jf-secondary is-active jf-motion-tool' : 'jf-secondary jf-motion-tool'} onClick={() => void toggleMotion()} disabled={!ready}><Smartphone size={17} />{motion ? c.motionOn : c.motion}</button>}
      <p className="jf-small">{c.motionHint}</p>
      <p className="jf-status" role="status" aria-live="polite">{c[status]}</p>
      {error && <div className="jf-error" role="alert"><span>{c.errors[error]}</span><button onClick={() => setError(null)} aria-label={c.dismiss}><X size={16} /></button></div>}
    </div>
  </div>
}

/** 保留已对齐成品的像素坐标及透明轮廓，以便和匹配的表情贴图共用。 */
function preparedSticker(source: HTMLImageElement, landmarks: Landmark[] | null): Sticker {
  const image = document.createElement('canvas')
  image.width = source.naturalWidth
  image.height = source.naturalHeight
  const context = image.getContext('2d')
  if (!context) throw new Error('Prepared portrait canvas is unavailable')
  context.drawImage(source, 0, 0)
  return { image, landmarks }
}
