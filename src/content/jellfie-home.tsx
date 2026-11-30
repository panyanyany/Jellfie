import { useState } from 'react'
import { ArrowRight, MoveUpRight } from 'lucide-react'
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

/** 静态和完整应用共用游客首页，后者额外提供创作导航。 */
export function JellfieHome() {
  const locale = useLocale(), c = locale === 'zh' ? jellfieZh : jellfieEn
  const [selected, setSelected] = useState<FeaturedPortrait>(featuredPortraits[0])
  const alternateLocale = locale === 'zh' ? 'en' : 'zh'
  const createPath = localePath(locale, '/create/')

  return <div className="jf"><link rel="stylesheet" href={jellfieAsset('site.css')} precedence="jellfie" />
    <header className="jf-nav jf-home-nav">
      <a className="jf-logo" href={localePath(locale, '/')} aria-label={site.brandName}><span className="jf-mark" aria-hidden><i /><i /></span>{site.brandName.toLowerCase()}<span className="jf-logo-dot">.</span></a>
      <nav aria-label={c.navPlay}><a href="#playground">{c.navPlay}</a><a href="#faq">{c.navFaq}</a></nav>
      <div className="jf-home-nav-actions">
        <a className="jf-language" href={localePath(alternateLocale, '/')} lang={alternateLocale === 'zh' ? 'zh-CN' : 'en'}>{c.language}<MoveUpRight size={14} /></a>
        {createPath && <a className="jf-primary" href={createPath}>{c.create}<ArrowRight size={17} aria-hidden /></a>}
      </div>
    </header>
    <main>
      <section className="jf-home" id="examples" aria-labelledby="jf-title">
        <div className="jf-home-intro">
          <h1 id="jf-title">{c.live}</h1>
          <p>{c.playHint}</p>
        </div>
        <div className="jf-workspace">
          <section className="jf-workspace-roles" aria-labelledby="jf-role-title">
            <h2 id="jf-role-title">{c.chooseRole}</h2>
            <div className="jf-featured-list" role="group" aria-labelledby="jf-role-title">
              {featuredPortraits.map(portrait => <button type="button" key={portrait.asset} aria-pressed={portrait.asset === selected.asset} onClick={() => setSelected(portrait)}>
                <img src={jellfieAsset(portrait.asset)} alt="" />{portrait.subject === 'pet' ? c.catRole : c.humanRole}
              </button>)}
            </div>
            {createPath && <a className="jf-demo-link" href={`${createPath}?subject=cat`}>{c.createCat}<ArrowRight size={15} aria-hidden /></a>}
          </section>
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
            workspace
          />
        </div>
      </section>
      <section className="jf-faq" id="faq"><h2>{c.faqTitle}</h2><div>{c.faqs.map(item => <details key={item.q}><summary>{item.q}<span aria-hidden>+</span></summary><p>{item.a}</p></details>)}</div></section>
    </main>
    <footer className="jf-footer"><a className="jf-logo" href={localePath(locale, '/')}>{site.brandName.toLowerCase()}.</a><span>{c.footer}</span><div><span>© {new Date().getFullYear()} {site.brandName}</span></div></footer>
  </div>
}
