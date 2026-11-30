import { createRoot } from 'react-dom/client'
import { localePath } from '#/config/site'
import { useLocale } from '#/lib/i18n'
import { JellfieHome } from './content/jellfie-home'
import { jellfieAsset } from './content/jellfie-asset'
import { StudioInstant } from './content/studio-instant'
import { studioCopy } from './content/studio-copy'

function Create() {
  const locale = useLocale()
  const copy = studioCopy(locale)
  const cat = new URLSearchParams(location.search).get('subject') === 'cat'
  const createPath = localePath(locale, '/create/')
  return <main className="jf jf-studio">
    <link rel="stylesheet" href={jellfieAsset('site.css')} precedence="jellfie" />
    <div className="jf-studio-top"><a className="jf-studio-back" href={localePath(locale, '/')}>{copy.back}</a></div>
    <div className="jf-studio-body">
      <header className="jf-studio-heading"><h1>{copy.title}</h1><p>{copy.description}</p></header>
      <div className="jf-studio-subjects" role="group" aria-label={copy.subject}>
        <a href={createPath} aria-current={!cat ? 'page' : undefined}>{copy.faceMode}</a>
        <a href={createPath + '?subject=cat'} aria-current={cat ? 'page' : undefined}>{copy.catMode}</a>
      </div>
      <StudioInstant subject={cat ? 'cat' : 'face'} hydrated />
    </div>
  </main>
}

createRoot(document.getElementById('root')!).render(location.pathname.includes('/create') ? <Create /> : <JellfieHome />)
