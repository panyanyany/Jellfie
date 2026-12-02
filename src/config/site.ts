export type Locale = 'en' | 'zh'
export const site = {
  brandName: 'Jellfie',
  keyword: 'Jelly Avatar',
  githubUrl: 'https://github.com/panyanyany/Jellfie',
  upload: { maxBytes: 10 * 1024 * 1024, contentTypes: ['image/jpeg', 'image/png', 'image/webp'] },
}

/** 静态导出按语言提供两个入口。 */
export function localePath(locale: Locale, path: string) {
  if (locale === 'en') return path
  return path === '/' ? '/zh/' : '/zh' + path
}

export const LOCALE_META = { en: { tag: 'en' }, zh: { tag: 'zh-CN' } } as const
