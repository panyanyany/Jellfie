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

/** 静态和自托管应用共用游客首页，提供创作与开源仓库入口。 */
export function JellfieHome() {
  const locale = useLocale(), c = locale === 'zh' ? jellfieZh : jellfieEn
  const [selected, setSelected] = useState<FeaturedPortrait>(featuredPortraits[0])
  const alternateLocale = locale === 'zh' ? 'en' : 'zh'
  const createPath = localePath(locale, '/create/')
  const githubUrl = site.githubUrl || null

  return <div className="jf"><link rel="stylesheet" href={jellfieAsset('site.css')} precedence="jellfie" />
    <header className="jf-nav jf-home-nav">
      <a className="jf-logo" href={localePath(locale, '/')} aria-label={site.brandName}><span className="jf-mark" aria-hidden><i /><i /></span>{site.brandName.toLowerCase()}<span className="jf-logo-dot">.</span></a>
      <nav aria-label={c.navLabel}>
        <a href="#playground">{c.navPlay}</a>
        <a href="#features">{c.navFeatures}</a>
        <a href="#how-it-works">{c.navHow}</a>
        <a href="#faq">{c.navFaq}</a>
      </nav>
      <div className="jf-home-nav-actions">
        {githubUrl && <a className="jf-github" href={githubUrl} target="_blank" rel="noopener noreferrer" aria-label={c.githubLabel}>
          <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true">
            <path d="M12 .5a12 12 0 0 0-3.79 23.39c.6.11.82-.26.82-.58v-2.02c-3.34.73-4.04-1.61-4.04-1.61a3.18 3.18 0 0 0-1.33-1.76c-1.09-.74.08-.73.08-.73a2.52 2.52 0 0 1 1.84 1.24 2.56 2.56 0 0 0 3.5 1 2.56 2.56 0 0 1 .76-1.6c-2.67-.3-5.47-1.33-5.47-5.93a4.64 4.64 0 0 1 1.24-3.22 4.3 4.3 0 0 1 .12-3.18s1.01-.32 3.3 1.23a11.38 11.38 0 0 1 6 0c2.29-1.55 3.3-1.23 3.3-1.23a4.3 4.3 0 0 1 .12 3.18 4.64 4.64 0 0 1 1.24 3.22c0 4.61-2.8 5.63-5.48 5.92a2.86 2.86 0 0 1 .82 2.22v3.29c0 .32.21.7.82.58A12 12 0 0 0 12 .5Z" />
          </svg>
          <span>{c.github}</span>
        </a>}
        <a className="jf-language" href={localePath(alternateLocale, '/')} lang={alternateLocale === 'zh' ? 'zh-CN' : 'en'}>{c.language}<MoveUpRight size={14} aria-hidden /></a>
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

      <section className="jf-seo-section jf-what" id="what-is" aria-labelledby="jf-what-title">
        <div className="jf-seo-head">
          <p className="jf-section-label">{c.home.whatIs.label}</p>
          <h2 id="jf-what-title">{c.home.whatIs.title}</h2>
        </div>
        <div className="jf-what-body">
          {c.home.whatIs.paragraphs.map(text => <p key={text}>{text}</p>)}
        </div>
      </section>

      <section className="jf-seo-section jf-features" id="features" aria-labelledby="jf-features-title">
        <p className="jf-section-label">{c.home.features.label}</p>
        <h2 id="jf-features-title">{c.home.features.title}</h2>
        <div className="jf-card-grid">
          {c.home.features.items.map(item => <article className="jf-info-card" key={item.title}>
            <h3>{item.title}</h3>
            <p>{item.body}</p>
          </article>)}
        </div>
      </section>

      <section className="jf-how" id="how-it-works" aria-labelledby="jf-how-title">
        <p className="jf-section-label">{c.home.howItWorks.label}</p>
        <h2 id="jf-how-title">{c.home.howItWorks.title}</h2>
        <ol className="jf-steps">
          {c.home.howItWorks.steps.map((step, index) => <li key={step.title}>
            <span className={`jf-step-number jf-step-${index}`} aria-hidden>{index + 1}</span>
            <h3>{step.title}</h3>
            <p>{step.body}</p>
          </li>)}
        </ol>
      </section>

      <section className="jf-seo-section jf-ideas" id="ideas" aria-labelledby="jf-ideas-title">
        <p className="jf-section-label">{c.home.ideas.label}</p>
        <h2 id="jf-ideas-title">{c.home.ideas.title}</h2>
        <div className="jf-card-grid">
          {c.home.ideas.items.map(item => <article className="jf-info-card" key={item.title}>
            <h3>{item.title}</h3>
            <p>{item.body}</p>
          </article>)}
        </div>
      </section>

      <section className="jf-faq" id="faq" aria-labelledby="jf-faq-title">
        <h2 id="jf-faq-title">{c.faqTitle}</h2>
        <div>
          {c.faqs.map(item => <details key={item.q}>
            <summary>{item.q}<span aria-hidden>+</span></summary>
            <p>{item.a}</p>
          </details>)}
        </div>
      </section>

      <section className="jf-closing" aria-labelledby="jf-closing-title">
        <h2 id="jf-closing-title">{c.home.closing.title}</h2>
        <p>{c.home.closing.body}</p>
        <div className="jf-closing-actions">
          <a className="jf-primary" href={createPath}>{c.home.closing.createAction}<ArrowRight size={17} aria-hidden /></a>
          <a className="jf-closing-secondary" href={`${createPath}?subject=cat`}>{c.home.closing.catAction}<ArrowRight size={16} aria-hidden /></a>
        </div>
      </section>
    </main>
    <footer className="jf-footer"><a className="jf-logo" href={localePath(locale, '/')}>{site.brandName.toLowerCase()}.</a><span>{c.footer}</span><div>{githubUrl && <a href={githubUrl} target="_blank" rel="noopener noreferrer">{c.github}</a>}<span>© {new Date().getFullYear()} {site.brandName}</span></div></footer>
  </div>
}
