export type Locale = 'en' | 'zh'
export const site = { brandName: 'Jellfie', keyword: 'Jelly Selfie' }

/** 静态导出按语言提供两个入口。 */
export function localePath(locale: Locale, path: string) {
  if (locale === 'en') return path
  return path === '/' ? '/zh/' : '/zh' + path
}
