import { useEffect, useRef, useState, type FormEvent } from 'react'
import { ArrowUpRight, Download, ImagePlus, RotateCcw, ScanFace } from 'lucide-react'
import { Turnstile } from '#/components/Turnstile'
import { site } from '#/config/site'
import { api, errorCode } from '#/lib/api'
import { useLocale } from '#/lib/i18n'
import { publicApiRequest } from '#/lib/public-configuration'
import { STUDIO_TURNSTILE_ACTION } from '#/lib/studio-api'
import type { StudioSubject } from '#/shared/studio-grid'
import { isStudioPortraitId, studioPortraitGridRequest, studioPortraitIdHeader } from '#/shared/studio-portrait-id'
import { JellfieStage } from './jellfie-stage'
import type { PortraitLandmark } from './jellfie-studio-portrait'
import { studioCopy } from './studio-copy'

type Draft = { url: string; blob: Blob; portraitId?: never } | { url: string; blob?: never; portraitId: string }
type Preview = { url: string; landmarks: PortraitLandmark[] }
type Availability = { available: boolean; sample: boolean; turnstileSiteKey?: string | null; portraitHandoff?: boolean }

/** 本页在内存准备贴图，交给现有果冻舞台；离开即释放所有成品地址。 */
export function StudioInstant({ subject, hydrated }: { subject: StudioSubject; hydrated: boolean }) {
  const t = studioCopy(useLocale())
  const cat = subject === 'cat'
  const [availability, setAvailability] = useState<Availability | null>(null)
  const [file, setFile] = useState<File | null>(null)
  const [pending, setPending] = useState<'portrait' | 'grid' | 'prepare' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [gridFailed, setGridFailed] = useState(false)
  const [gridClosed, setGridClosed] = useState(false)
  const [retryGridImage, setRetryGridImage] = useState<Blob | null>(null)
  const [retakeVerification, setRetakeVerification] = useState(false)
  const [sheet, setSheet] = useState<string | null>(null)
  const [thumbnail, setThumbnail] = useState<string | null>(null)
  const [preview, setPreview] = useState<Preview | null>(null)
  const [token, setToken] = useState<string | null>(null)
  const [resetKey, setResetKey] = useState(0)
  const [verificationError, setVerificationError] = useState(false)
  const [availabilityError, setAvailabilityError] = useState<string | null>(null)
  const [availabilityRetry, setAvailabilityRetry] = useState(0)
  const active = useRef<AbortController | null>(null)
  const siteKey = availability?.turnstileSiteKey ?? null
  const requiresCaptcha = Boolean(siteKey && !availability?.sample)

  /** Turnstile 票据单次有效，每次向后端提交后或验证失败重试时刷新重新出题。 */
  function refreshVerification() {
    setToken(null)
    setVerificationError(false)
    setResetKey(current => current + 1)
  }

  useEffect(() => {
    const loading = new AbortController()
    void api<Availability>('/api/portrait-preview', { signal: loading.signal })
      .then(info => {
        if (loading.signal.aborted) return
        setAvailability(info)
        setAvailabilityError(null)
      })
      .catch(failure => {
        if (!loading.signal.aborted) setAvailabilityError(errorCode(failure))
      })
    return () => loading.abort()
  }, [availabilityRetry])
  useEffect(() => () => active.current?.abort(), [])
  useEffect(() => () => { if (draft) URL.revokeObjectURL(draft.url) }, [draft])
  useEffect(() => () => { if (sheet) URL.revokeObjectURL(sheet) }, [sheet])
  useEffect(() => {
    const url = file ? URL.createObjectURL(file) : null
    setThumbnail(url)
    return () => { if (url) URL.revokeObjectURL(url) }
  }, [file])
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview.url) }, [preview])

  /** 审核通过才用刚刚展示的头像生成四格，重做头像始终使用原始照片。 */
  async function generate(kind: 'portrait' | 'grid', localGrid?: Blob) {
    const input = kind === 'portrait' ? file : draft?.blob
    const portraitId = kind === 'grid' ? draft?.portraitId : undefined
    const verify = requiresCaptcha && !portraitId
    if (active.current || (!localGrid && ((!input && !portraitId) || (kind === 'grid' && gridClosed)))) return
    const controller = new AbortController()
    const failedMessage = kind === 'grid' ? t.instantGridFailed : cat ? t.catDraftFailed : t.instantFailed
    /** 忽略切换模式后才收到的旧回应，并区分确认图失败和四格失败。 */
    function reportFailure(message: string) {
      if (controller.signal.aborted) return
      setError(message)
      if (kind === 'grid') setGridFailed(true)
    }

    setError(null)
    if (!localGrid && verify && !token) {
      reportFailure(t.captchaRequired)
      return
    }
    if (input && (input.size > site.upload.maxBytes || !(site.upload.contentTypes as readonly string[]).includes(input.type))) {
      reportFailure(t.formats(site.upload.maxBytes / (1024 * 1024)))
      return
    }
    active.current = controller
    setPending(kind)
    let preparing = false
    let submitted = false
    let locatingCat = cat && kind === 'portrait'
    /** 复用已收到的四格重做贴图，无需向服务端再次提交。 */
    async function prepareGrid(image: Blob) {
      preparing = true
      setPending('prepare')
      const { prepareStudioPortrait } = await import('./jellfie-studio-portrait')
      if (controller.signal.aborted) return
      const { atlas, landmarks } = await prepareStudioPortrait(image, subject, controller.signal)
      if (!controller.signal.aborted) {
        if (preview) setSheet(URL.createObjectURL(image))
        setPreview({ url: URL.createObjectURL(atlas), landmarks })
        setRetryGridImage(null)
        setGridFailed(false)
      }
    }
    try {
      if (localGrid) {
        await prepareGrid(localGrid)
        return
      }
      if (locatingCat && file) {
        const { canLocateStudioCat } = await import('./jellfie-studio-portrait')
        if (controller.signal.aborted) return
        const visible = await canLocateStudioCat(file)
        if (controller.signal.aborted) return
        if (!visible) {
          reportFailure(t.catPhotoInvalid)
          return
        }
        locatingCat = false
      }
      let path = `/api/portrait-preview?kind=${kind}${cat ? '&subject=cat' : ''}`
      let body: BodyInit, headers: HeadersInit | undefined
      if (portraitId) {
        const request = studioPortraitGridRequest(portraitId)
        path = request.path
        body = request.body
        headers = request.headers
      } else {
        const form = new FormData()
        if (!input) return
        form.set('file', input)
        if (token) form.set('turnstileToken', token)
        body = form
      }
      submitted = true
      const { url } = publicApiRequest(path)
      const response = await fetch(url, { method: 'POST', body, headers, signal: controller.signal })
      if (!response.ok) {
        const result: unknown = await response.json().catch(() => null)
        const code = result && typeof result === 'object' && 'error' in result ? result.error : null
        if (portraitId && (code === 'studio_portrait_expired' || code === 'studio_portrait_used'
          || code === 'studio_generation_uncertain' || code === 'studio_invalid_grid')) setGridClosed(true)
        const message = code === 'studio_portrait_expired' ? t.draftExpired
          : code === 'studio_portrait_used' ? t.gridAlreadySubmitted
          : code === 'studio_portrait_store_unavailable' ? t.draftStorageUnavailable
          : code === 'studio_portrait_store_misconfigured' ? t.draftStorageMisconfigured
          : code === 'studio_invalid_grid' && portraitId ? t.handoffGridUnavailable
          : code === 'studio_moderation_political' ? t.moderationPolitical
          : code === 'studio_moderation_unsafe' ? t.moderationUnsafe
          : code === 'moderation_unavailable' || code === 'moderation_not_configured' ? t.moderationUnavailable
          : code === 'captcha_required' ? t.captchaRequired
          : code === 'captcha_failed' ? t.captchaFailed
          : code === 'captcha_unavailable' || code === 'captcha_not_configured' ? t.captchaUnavailable
          : code === 'studio_generation_uncertain' ? (portraitId ? t.handoffGridUncertain : t.instantUncertain)
          : code === 'studio_generation_image_too_large' ? t.generationImageTooLarge
          : response.status === 429 ? t.instantLimit
          : response.status === 503 ? t.unavailable
          : failedMessage
        if (code === 'captcha_required' && !siteKey) setAvailabilityRetry(current => current + 1)
        const requestId = response.headers.get('X-Request-ID')
        reportFailure(requestId && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(requestId)
          ? `${message} ${t.requestReference(requestId)}` : message)
        return
      }
      if (portraitId && !controller.signal.aborted) setGridClosed(true)
      const image = await response.blob()
      if (controller.signal.aborted) return
      if (!image.size || !(site.upload.contentTypes as readonly string[]).includes(image.type)) {
        reportFailure(failedMessage)
        return
      }
      if (kind === 'portrait') {
        const issuedId = response.headers.get(studioPortraitIdHeader)
        if (availability?.portraitHandoff && !isStudioPortraitId(issuedId)) {
          reportFailure(failedMessage)
          return
        }
        const url = URL.createObjectURL(image)
        setDraft(isStudioPortraitId(issuedId) ? { url, portraitId: issuedId } : { url, blob: image })
        setGridFailed(false)
        setGridClosed(false)
        setRetryGridImage(null)
        setRetakeVerification(false)
        setSheet(null)
        setPreview(null)
        return
      }
      // 首次可查看原始四格。重做期间保留此前已成功的四格和成品。
      if (!preview) setSheet(URL.createObjectURL(image))
      if (portraitId) setRetryGridImage(image)
      await prepareGrid(image)
    } catch (failure) {
      if (!controller.signal.aborted) {
        console.error('studio preview failed', errorCode(failure), failure)
        reportFailure(locatingCat ? t.catPhotoCheckUnavailable : preparing ? t.preparationFailed : failedMessage)
      }
    } finally {
      active.current = null
      if (!controller.signal.aborted) {
        setPending(null)
        if (submitted && verify) refreshVerification()
      }
    }
  }

  /** 换原图时释放上一张照片派生的所有结果；第一步未生成确认图且票据未消耗时直接保留，已有确认图回到第一步时会随组件重新挂载自动出题。 */
  function selectPhoto(selected: File | null) {
    setFile(selected)
    setDraft(null)
    setGridFailed(false)
    setGridClosed(false)
    setRetryGridImage(null)
    setRetakeVerification(false)
    setSheet(null)
    setPreview(null)
    setError(null)
    if (requiresCaptcha && verificationError) refreshVerification()
  }

  function submitPortrait(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!draft) void generate('portrait')
  }

  /** 审看时先不加载验证码。主动重做头部才继续验证。 */
  function retakePortrait() {
    if (draft?.portraitId && blockedByCaptcha && !retakeVerification) {
      setRetakeVerification(true)
      return
    }
    void generate('portrait')
  }

  const status = pending === 'portrait' ? t.generatingDraft
    : pending === 'grid' ? t.status.processing : pending === 'prepare' ? t.preparingPortrait : null
  const blockedByCaptcha = requiresCaptcha && !token
  const captchaWidget = requiresCaptcha && siteKey ? (
    <div className="jf-studio-captcha">
      <Turnstile
        siteKey={siteKey}
        onToken={next => { setToken(next); if (next) setVerificationError(false) }}
        resetKey={resetKey}
        action={STUDIO_TURNSTILE_ACTION}
        onError={() => setVerificationError(true)}
      />
      {verificationError && (
        <div className="jf-studio-captcha-error">
          <p role="alert">{t.captchaUnavailable}</p>
          <button type="button" className="jf-studio-redo" onClick={refreshVerification} disabled={pending !== null}>
            {t.retryVerification}
          </button>
        </div>
      )}
    </div>
  ) : !availability && availabilityError ? (
    <div className="jf-studio-captcha">
      <div className="jf-studio-captcha-error">
        <p role="alert">{availabilityError === 'studio_portrait_store_misconfigured' ? t.draftStorageMisconfigured
          : availabilityError === 'studio_portrait_store_unavailable' ? t.draftStorageUnavailable : t.captchaUnavailable}</p>
        <button type="button" className="jf-studio-redo" onClick={() => setAvailabilityRetry(current => current + 1)} disabled={pending !== null}>
          {availabilityError.startsWith('studio_portrait_store_') ? t.tryAgain : t.retryVerification}
        </button>
      </div>
    </div>
  ) : null
  return <div className="jf-studio-grid">
    <div className="jf-studio-rail">
      <form className="jf-studio-card jf-studio-upload" onSubmit={submitPortrait}>
        <h2 className="jf-studio-step-title">{t.draftStep}</h2>
        <label className="jf-studio-picker" htmlFor="studio-photo">
          {thumbnail ? <img src={thumbnail} alt="" /> : <span className="jf-studio-picker-icon"><ImagePlus size={25} aria-hidden /></span>}
          <span className="jf-studio-picker-text">
            <strong>{file ? t.changePhoto : t.photo}</strong>
            <span title={file?.name}>{file?.name ?? t.formats(site.upload.maxBytes / (1024 * 1024))}</span>
          </span>
        </label>
        <input className="sr-only" id="studio-photo" type="file" accept={site.upload.contentTypes.join(',')}
          aria-describedby={cat ? 'studio-cat-guide' : undefined}
          disabled={!hydrated || pending !== null} onChange={event => {
            const selected = event.currentTarget.files?.[0]
            if (selected) selectPhoto(selected)
          }} />
        {cat && <p id="studio-cat-guide" className="jf-studio-note">{t.catPhotoGuide}</p>}
        <p className="jf-studio-note">{availability?.sample ? t.instantSample : availability?.portraitHandoff ? t.handoffNotice : t.instantNotice}</p>
        {!draft && captchaWidget}
        {availability?.available === false && <p role="alert">{t.unavailable}</p>}
        {!draft && <button type="submit" className="jf-studio-submit" disabled={!file || !availability?.available || pending !== null || blockedByCaptcha}>
          <span>{pending === 'portrait' ? t.generatingDraft : t.generateDraft}</span><ArrowUpRight size={19} aria-hidden />
        </button>}
      </form>
      {draft && <section className="jf-studio-card jf-studio-sheet jf-studio-review" aria-labelledby="studio-draft-title">
        <h2 id="studio-draft-title">{t.reviewDraft}</h2>
        <div className="jf-studio-sheet-image"><img src={draft.url} alt={t.draftAlt} /></div>
        <p className="jf-studio-note">{t.draftHelp}</p>
        {(!draft.portraitId || retakeVerification) && captchaWidget}
        <div className="jf-studio-review-actions">
          <button type="button" className="jf-studio-redo" onClick={retakePortrait}
            disabled={pending !== null || (blockedByCaptcha && (!draft.portraitId || retakeVerification))}>
            <RotateCcw size={16} aria-hidden />{pending === 'portrait' ? t.generatingDraft : t.regenerateDraft}
          </button>
          <button type="button" className="jf-studio-submit" onClick={() => void generate('grid', retryGridImage ?? undefined)}
            disabled={pending !== null || (gridClosed && !retryGridImage) || (!draft.portraitId && blockedByCaptcha)}>
            <span>{pending === 'grid' || pending === 'prepare' ? status
              : retryGridImage ? t.retryPreparation : gridClosed && preview ? t.gridCreated
                : gridFailed && !gridClosed ? t.retryGrid : t.approveDraft}</span><ArrowUpRight size={19} aria-hidden />
          </button>
        </div>
      </section>}
      {error && <p className="jf-studio-card jf-studio-error" role="alert">{error}</p>}
      {status && <p className="sr-only" role="status">{status}</p>}
      {sheet ? <section className="jf-studio-card jf-studio-sheet" aria-labelledby="studio-sheet-title">
        <h2 id="studio-sheet-title">{t.expressionSheet}</h2>
        <div className="jf-studio-sheet-image">
          <img src={sheet} alt={t.expressionSheetAlt} />
          <ol>{t.expressionSlots.map(slot => <li key={slot}><span>{slot}</span></li>)}</ol>
        </div>
      </section> : null}
    </div>
    <section className="jf-studio-result" aria-label={t.play}>
      {preview ? <>
        <div className="jf-studio-result-heading">
          <h2>{t.previewTitle}</h2>
          <a href="#studio-preview-wallpaper-download"><Download size={16} aria-hidden />{t.wallpaperLink}</a>
        </div>
        <JellfieStage portrait={{ src: preview.url, expressionAtlas: preview.url, prepared: true,
          landmarks: preview.landmarks, subject: cat ? 'pet' : 'face', label: cat ? t.catPortrait : t.portrait }} idPrefix="studio-preview" allowDownloads />
      </> : (
        <div className="jf-studio-empty">
          <span className="jf-studio-empty-icon"><ScanFace size={48} strokeWidth={1.35} aria-hidden /></span>
          <h2>{t.previewTitle}</h2>
          <p>{status ?? t.previewEmpty}</p>
        </div>
      )}
    </section>
  </div>
}
