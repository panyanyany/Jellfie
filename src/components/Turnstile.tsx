import { useEffect, useRef } from 'react'
import { LOCALE_META } from '#/config/site'
import { useLocale } from '#/lib/i18n'

type TurnstileApi = {
  render: (element: HTMLElement, options: Record<string, unknown>) => string
  remove: (widgetId: string) => void
}

const SCRIPT_SRC = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit'

/** 同页共用脚本，加载失败移除旧标签，让访客能重新验证。 */
function loadScript(onReady: () => void, onError: () => void) {
  if ((window as unknown as { turnstile?: TurnstileApi }).turnstile) {
    onReady()
    return
  }
  const existing = document.querySelector<HTMLScriptElement>('script[data-turnstile]')
  const script = existing ?? document.createElement('script')
  const scriptError = () => { script.remove(); onError() }
  const scriptLoaded = () => {
    if ((window as unknown as { turnstile?: TurnstileApi }).turnstile) onReady()
    else scriptError()
  }
  script.addEventListener('load', scriptLoaded, { once: true })
  script.addEventListener('error', scriptError, { once: true })
  if (!existing) {
    script.src = SCRIPT_SRC
    script.async = true
    script.dataset.turnstile = '1'
    document.head.appendChild(script)
  }
  return () => {
    script.removeEventListener('load', scriptLoaded)
    script.removeEventListener('error', scriptError)
  }
}

// Cloudflare Turnstile：服务端配置了站点密钥才渲染。token 单次有效，
// 每次提交后递增 resetKey 让组件重新出题
export function Turnstile({ siteKey, onToken, resetKey, action, onError }: {
  siteKey: string; onToken: (token: string | null) => void; resetKey: number; action?: string; onError?: () => void
}) {
  const ref = useRef<HTMLDivElement>(null)
  const onTokenRef = useRef(onToken)
  const onErrorRef = useRef(onError)
  onTokenRef.current = onToken
  onErrorRef.current = onError
  const locale = useLocale()

  useEffect(() => {
    let widgetId: string | null = null
    let cancelled = false
    const emit = (token: string | null) => { if (!cancelled) onTokenRef.current(token) }
    const failed = () => {
      emit(null)
      if (!cancelled) onErrorRef.current?.()
    }
    onTokenRef.current(null)
    const stopLoading = loadScript(() => {
      const turnstile = (window as unknown as { turnstile?: TurnstileApi }).turnstile
      if (cancelled || !ref.current) return
      if (!turnstile) { failed(); return }
      widgetId = turnstile.render(ref.current, {
        sitekey: siteKey,
        language: LOCALE_META[locale].tag.toLowerCase(),
        ...(action ? { action } : {}),
        callback: emit,
        'expired-callback': () => emit(null),
        'error-callback': failed,
      })
    }, failed)
    return () => {
      cancelled = true
      stopLoading?.()
      if (widgetId) (window as unknown as { turnstile?: TurnstileApi }).turnstile?.remove(widgetId)
    }
  }, [siteKey, resetKey, locale, action])

  return <div ref={ref} data-testid="turnstile" />
}
