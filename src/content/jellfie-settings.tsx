import { ChevronDown } from 'lucide-react'
import { Fragment, useEffect, useId, useRef, useState, type ReactNode } from 'react'
import type { JellfieCopy } from './jellfie-copy'

const categories = ['appearance', 'feel', 'expression', 'hit'] as const
type Category = typeof categories[number]
type SettingsProps = Record<Category, ReactNode> & { labels: JellfieCopy['settingsMenus']; idPrefix: string }

/** 四个入口共享一个展开状态。每个面板紧跟自己的按钮，便于用 Tab 进入选项。 */
export function JellfieSettings({ labels, idPrefix, ...panels }: SettingsProps) {
  const [open, setOpen] = useState<Category | null>(null)
  const settings = useRef<HTMLDivElement>(null)
  const triggers = useRef<Partial<Record<Category, HTMLButtonElement>>>({})

  useEffect(() => {
    if (!open) return
    // 等外部按钮完成点击后再收起面板，避免按下时移动按钮而丢掉点击。
    const dismiss = (event: Event) => {
      if (settings.current && !event.composedPath().includes(settings.current)) setOpen(null)
    }
    document.addEventListener('click', dismiss)
    return () => document.removeEventListener('click', dismiss)
  }, [open])

  return <div ref={settings} className="jf-settings" onKeyDown={event => {
    if (event.key !== 'Escape' || !open || event.defaultPrevented) return
    event.preventDefault()
    triggers.current[open]?.focus()
    setOpen(null)
  }}>
    {categories.map(category => {
      const id = `${idPrefix}-settings-${category}`
      return <Fragment key={category}>
        <button ref={button => { if (button) triggers.current[category] = button }} id={id}
          type="button" className="jf-settings-trigger" aria-expanded={open === category}
          aria-controls={`${id}-panel`} onClick={() => setOpen(current => current === category ? null : category)}>
          {labels[category]}<ChevronDown size={14} aria-hidden />
        </button>
        <section id={`${id}-panel`} className="jf-settings-panel" aria-labelledby={id} hidden={open !== category}>
          {panels[category]}
        </section>
      </Fragment>
    })}
  </div>
}

type RangeOptionsProps<T extends string | number> = {
  label: string
  value: T
  options: readonly { value: T; label: string }[]
  onChange: (value: T) => void
  disabled?: boolean
  id?: string
}

/** 分档保留原生单选的选中状态、方向键和禁用行为。 */
export function RangeOptions<T extends string | number>({ label, value, options, onChange, disabled, id }: RangeOptionsProps<T>) {
  const name = useId()
  return <fieldset className="jf-setting-options" id={id} disabled={disabled}>
    <legend>{label}</legend>
    <div>{options.map(option => <label key={option.value}>
      <input type="radio" name={name} value={option.value}
        checked={option.value === value} onChange={() => onChange(option.value)} />
      <span>{option.label}</span>
    </label>)}</div>
  </fieldset>
}
