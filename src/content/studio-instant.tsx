import { useEffect, useRef, useState, type FormEvent } from 'react'
import { ArrowUpRight, Download, ImagePlus, RotateCcw, ScanFace } from 'lucide-react'
import { Turnstile } from '#/components/Turnstile'
import { site } from '#/config/site'
import { api, errorCode } from '#/lib/api'
import { useLocale } from '#/lib/i18n'
import { publicApiRequest } from '#/lib/public-configuration'
import { STUDIO_TURNSTILE_ACTION } from '#/lib/studio-api'
import type { StudioSubject } from '#/shared/studio-grid'
import { studioPortraitGridRequest } from '#/shared/studio-portrait-id'
import { JellfieStage } from './jellfie-stage'
import type { PortraitLandmark } from './jellfie-studio-portrait'
import { studioCopy } from './studio-copy'
import { isStudioSubmissionUncertain, keepStudioSubmissionAfterRejection, readStudioResultImage, readStudioTaskId, waitForStudioTask, type StudioTaskActivity } from './studio-instant-task'

type Draft = { url: string; blob: Blob; portraitId?: never } | { url: string; blob?: never; portraitId: string }
type Preview = { url: string; landmarks: PortraitLandmark[] }
type Availability = {
  available: boolean
  sample: boolean
  turnstileSiteKey?: string | null
  portraitHandoff?: boolean
  asyncTasks?: boolean
  submissionEpoch?: string
}
type CreationKind = 'portrait' | 'grid'
type TaskResume = { taskId: string } | { key: string; epoch: string }

/** 本页在内存准备贴图，交给现有果冻舞台；离开即释放所有成品地址。 */
export function StudioInstant({ subject, hydrated }: { subject: StudioSubject; hydrated: boolean }) {
  const t = studioCopy(useLocale())
  const cat = subject === 'cat'
  const [availability, setAvailability] = useState<Availability | null>(null)
  const [file, setFile] = useState<File | null>(null)
  const [pending, setPending] = useState<'portrait' | 'grid' | 'prepare' | null>(null)
  const [taskActivity, setTaskActivity] = useState<StudioTaskActivity | null>(null)
  const [taskResumes, setTaskResumes] = useState<Partial<Record<CreationKind, TaskResume>>>({})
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
  const portraitTaskKnown = taskResumes.portrait && 'taskId' in taskResumes.portrait

  /** 分开维护两个阶段，重做头像失败时仍能找回此前的四宫格。 */
  function updateTaskResume(kind: CreationKind, resume?: TaskResume) {
    setTaskResumes(current => ({ ...current, [kind]: resume }))
  }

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
  async function generate(kind: CreationKind, localGrid?: Blob) {
    const input = kind === 'portrait' ? file : draft?.blob
    const portraitId = kind === 'grid' ? draft?.portraitId : undefined
    const resume = localGrid ? undefined : taskResumes[kind]
    const recorded = resume && 'key' in resume ? resume : undefined
    let taskId = resume && 'taskId' in resume ? resume.taskId : undefined
    const verify = requiresCaptcha && !portraitId && !taskId
    if (active.current || (!localGrid && !taskId && ((!input && !portraitId) || (kind === 'grid' && gridClosed)))) return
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
    let checkingAvailability = false
    let awaitingAcceptance = false
    let locatingCat = cat && kind === 'portrait' && !taskId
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
      let response: Response | undefined
      if (!taskId) {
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
        const asyncSubmission = availability?.asyncTasks || Boolean(resume)
        if (asyncSubmission) {
          let epoch = recorded?.epoch
          if (!epoch) {
            // 新操作取当前 Redis 世代。旧提交的续查必须保留原世代与编号。
            checkingAvailability = true
            const current = await api<Availability>('/api/portrait-preview', { signal: controller.signal })
            controller.signal.throwIfAborted()
            if (!current.available || current.asyncTasks !== true || !current.submissionEpoch) {
              reportFailure(t.unavailable)
              return
            }
            epoch = current.submissionEpoch
            checkingAvailability = false
          }
          // 未确认提交结果时保留原编号和 Redis 世代，手动重试也不会新建付费任务。
          const key = recorded?.key ?? crypto.randomUUID()
          updateTaskResume(kind, { key, epoch })
          headers = new Headers(headers)
          headers.set('Idempotency-Key', key)
          headers.set('X-Studio-Epoch', epoch)
          awaitingAcceptance = true
        }
        submitted = true
        const { url } = publicApiRequest(path)
        response = await fetch(url, { method: 'POST', body, headers, signal: controller.signal })
        if (asyncSubmission) {
          if (response.status === 202) {
            taskId = await readStudioTaskId(response)
            updateTaskResume(kind, { taskId })
            awaitingAcceptance = false
          } else if (response.ok || isStudioSubmissionUncertain(response.status)) {
            reportFailure(t.taskSubmissionUnknown)
            return
          } else {
            awaitingAcceptance = false
          }
        }
      }
      if (taskId) {
        setTaskActivity('queued')
        response = await waitForStudioTask(taskId, controller.signal, (action, request) => {
          const { url } = publicApiRequest(`/api/portrait-preview?action=${action}`)
          return fetch(url, request)
        }, setTaskActivity)
      }
      if (!response) return
      if (!response.ok) {
        const result: unknown = await response.json().catch(() => null)
        const code = result && typeof result === 'object' && 'error' in result ? result.error : null
        if (taskId || !keepStudioSubmissionAfterRejection(Boolean(recorded), code)) updateTaskResume(kind)
        if (code === 'studio_task_expired') setAvailabilityRetry(current => current + 1)
        // 任务过期只清除续查数据，由服务端单独判定原头像是否还能提交。
        if (portraitId && (code === 'studio_portrait_expired' || code === 'studio_portrait_used'
          || code === 'studio_generation_uncertain' || code === 'studio_invalid_grid')) setGridClosed(true)
        const message = code === 'studio_task_expired' ? t.taskExpired
          : code === 'studio_portrait_expired' ? t.draftExpired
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
      if (portraitId && !taskId && !controller.signal.aborted) setGridClosed(true)
      const result = await readStudioResultImage(response, site.upload.contentTypes,
        kind === 'portrait' && Boolean(taskId || availability?.portraitHandoff))
      if (controller.signal.aborted) return
      if (!result) {
        reportFailure(taskId ? t.taskLookupFailed : failedMessage)
        return
      }
      const { image, portraitId: issuedId } = result
      if (taskId) {
        updateTaskResume(kind)
        if (portraitId) setGridClosed(true)
      }
      if (kind === 'portrait') {
        updateTaskResume('grid')
        const url = URL.createObjectURL(image)
        setDraft(issuedId ? { url, portraitId: issuedId } : { url, blob: image })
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
        reportFailure(checkingAvailability ? t.unavailable : locatingCat ? t.catPhotoCheckUnavailable : preparing ? t.preparationFailed
          : taskId ? t.taskLookupFailed : awaitingAcceptance ? t.taskSubmissionUnknown : failedMessage)
      }
    } finally {
      active.current = null
      if (!controller.signal.aborted) {
        setPending(null)
        setTaskActivity(null)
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
    setTaskResumes({})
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
    if (draft?.portraitId && blockedByCaptcha && !retakeVerification && !portraitTaskKnown) {
      setRetakeVerification(true)
      return
    }
    void generate('portrait')
  }

  const status = pending === 'prepare' ? t.preparingPortrait
    : taskActivity === 'queued' ? t.status.queued
    : taskActivity === 'moderating' ? t.taskModerating
    : taskActivity === 'reconnecting' ? t.taskReconnecting
    : pending === 'portrait' ? t.generatingDraft : pending === 'grid' ? t.status.processing : null
  const blockedByCaptcha = requiresCaptcha && !token && !portraitTaskKnown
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
        {!draft && !portraitTaskKnown && captchaWidget}
        {availability?.available === false && <p role="alert">{t.unavailable}</p>}
        {!draft && <button type="submit" className="jf-studio-submit" disabled={!file || !availability?.available || pending !== null || blockedByCaptcha}>
          <span>{pending === 'portrait' ? status : taskResumes.portrait ? t.checkSubmission : t.generateDraft}</span><ArrowUpRight size={19} aria-hidden />
        </button>}
      </form>
      {draft && <section className="jf-studio-card jf-studio-sheet jf-studio-review" aria-labelledby="studio-draft-title">
        <h2 id="studio-draft-title">{t.reviewDraft}</h2>
        <div className="jf-studio-sheet-image"><img src={draft.url} alt={t.draftAlt} /></div>
        <p className="jf-studio-note">{t.draftHelp}</p>
        {(!draft.portraitId || retakeVerification) && !portraitTaskKnown && captchaWidget}
        <div className="jf-studio-review-actions">
          <button type="button" className="jf-studio-redo" onClick={retakePortrait}
            disabled={pending !== null || (blockedByCaptcha && (!draft.portraitId || retakeVerification))}>
            <RotateCcw size={16} aria-hidden />{pending === 'portrait' ? status : taskResumes.portrait ? t.checkSubmission : t.regenerateDraft}
          </button>
          <button type="button" className="jf-studio-submit" onClick={() => void generate('grid', retryGridImage ?? undefined)}
            disabled={pending !== null || (gridClosed && !retryGridImage) || (!draft.portraitId && blockedByCaptcha)}>
            <span>{pending === 'grid' || pending === 'prepare' ? status
              : retryGridImage ? t.retryPreparation : taskResumes.grid ? t.checkSubmission : gridClosed && preview ? t.gridCreated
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
