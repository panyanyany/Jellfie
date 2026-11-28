import { useState } from 'react'
import { ArrowDown, MoveUpRight } from 'lucide-react'
import { localePath, site, type Locale } from '#/config/site'
import { useLocale } from '#/lib/i18n'
import { jellfieAsset } from './jellfie-asset'
import { jellfieEn, jellfieZh } from './jellfie-copy'
import { JellfieStage, type JellfiePortrait } from './jellfie-stage'

type FeaturedPortrait = Omit<JellfiePortrait, 'src' | 'expressionAtlas' | 'label'> & {
  asset: string
  atlas?: string
  label: Record<Locale, string>
}

/** 精选登记已准备的资源。即使以后加入宠物，也不在访客浏览器里跑模型。 */
const featuredPortraits: readonly [FeaturedPortrait, ...FeaturedPortrait[]] = [
  {
    asset: 'demo.png',
    atlas: 'demo-atlas.png',
    label: { en: jellfieEn.demo, zh: jellfieZh.demo },
    subject: 'face',
    async landmarks() {
      const moduleUrl = jellfieAsset('images.mjs')
      return (await import(/* @vite-ignore */ moduleUrl)).demoAtlasLandmarks
    },
  },
  {
    asset: 'demo-cat.png',
    atlas: 'demo-cat-atlas.png',
    label: { en: jellfieEn.demoCat, zh: jellfieZh.demoCat },
    subject: 'pet',
    // 预存 640×640 贴纸坐标系中的 4 点宠物头部关键点（左眼、右眼、鼻、颈），免模型直接支持眼神跟随与 2.5D 偏头。
    landmarks: [
      { x: 0.351231, y: 0.479569 },
      { x: 0.646027, y: 0.480969 },
      { x: 0.50629, y: 0.596009 },
      { x: 0.498629, y: 0.876066 },
    ],
  },
]

/** 双语静态示例首页。 */
export function JellfieHome() {
  const locale = useLocale(), c = locale === 'zh' ? jellfieZh : jellfieEn
  const [selected, setSelected] = useState<FeaturedPortrait>(featuredPortraits[0])
  const alternateLocale = locale === 'zh' ? 'en' : 'zh'

  return <div className="jf"><link rel="stylesheet" href={jellfieAsset('site.css')} precedence="jellfie" />
    <header className="jf-nav">
      <a className="jf-logo" href={localePath(locale, '/')} aria-label={site.brandName}><span className="jf-mark" aria-hidden><i /><i /></span>{site.brandName.toLowerCase()}<span className="jf-logo-dot">.</span></a>
      <a className="jf-language" href={localePath(alternateLocale, '/')} lang={alternateLocale === 'zh' ? 'zh-CN' : 'en'}>{c.language}<MoveUpRight size={14} /></a>
    </header>
    <main>
      <section className="jf-hero" id="examples" aria-labelledby="jf-title">
        <div className="jf-hero-copy">
          <h1 id="jf-title"><span className="jf-h1-label">{site.keyword}</span>{c.title}<br /><em>{c.titleAccent}</em></h1>
          <p className="jf-intro">{c.intro}</p>
          <div className="jf-feature-actions">
            <a className="jf-primary" href="#playground">{c.try}<ArrowDown size={18} /></a>
          </div>
          {featuredPortraits.length > 1 && <div className="jf-featured-list" role="group" aria-label={c.featured}>
            {featuredPortraits.map(portrait => <button type="button" key={portrait.asset} aria-pressed={portrait.asset === selected.asset} onClick={() => setSelected(portrait)}>
              <img src={jellfieAsset(portrait.asset)} alt="" />{portrait.label[locale]}
            </button>)}
          </div>}
        </div>
        <JellfieStage
          portrait={{
            ...selected,
            src: jellfieAsset(selected.asset),
            expressionAtlas: selected.atlas ? jellfieAsset(selected.atlas) : undefined,
            label: selected.label[locale],
          }}
          id="playground"
          idPrefix="jf"
          allowDownloads
        />
      </section>
      <section className="jf-faq" id="faq"><h2>{c.faqTitle}</h2><div>{c.faqs.map(item => <details key={item.q}><summary>{item.q}<span aria-hidden>+</span></summary><p>{item.a}</p></details>)}</div></section>
    </main>
    <footer className="jf-footer"><a className="jf-logo" href={localePath(locale, '/')}>{site.brandName.toLowerCase()}.</a><span>{c.footer}</span><div><span>© {new Date().getFullYear()} {site.brandName}</span></div></footer>
  </div>
}
