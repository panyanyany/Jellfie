import type { Locale } from '#/config/site'

/** 首页语言由静态入口决定。 */
export function useLocale(): Locale {
  return document.documentElement.lang === 'zh-CN' ? 'zh' : 'en'
}
