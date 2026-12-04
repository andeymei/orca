import { createElement } from 'react'
import { createPortal } from 'react-dom'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { recentTabSwitcherIcon } from '../recent-tab-switcher-icon'
import type { RecentTabSwitcherItem } from './recent-tab-switching'

function TabIcon({ item }: { item: RecentTabSwitcherItem }): React.JSX.Element {
  // Why: the icon is picked at runtime, so it is created rather than rendered as a JSX element.
  return createElement(recentTabSwitcherIcon(item), {
    className: 'size-3.5 shrink-0 text-muted-foreground'
  })
}

export function RecentTabSwitcherOverlay({
  items,
  selectedIndex
}: {
  items: readonly RecentTabSwitcherItem[]
  selectedIndex: number
}): React.JSX.Element {
  const t = useTranslate()
  return createPortal(
    <div className="pointer-events-none fixed inset-0 z-[100] flex items-start justify-center pt-[12vh]">
      <div
        className="w-[min(22.5rem,calc(100vw-3rem))] overflow-hidden rounded-lg border border-border bg-popover text-popover-foreground shadow-floating"
        role="listbox"
        aria-label={t('auto.components.tab.bar.RecentTabSwitcher.07ad4cd0b7', 'Switch tabs')}
      >
        <div className="border-b border-border px-2 py-1 text-2xs font-semibold text-muted-foreground">
          {t('auto.components.tab.bar.RecentTabSwitcher.329638ff6f', 'Switch Tab')}
        </div>
        <div className="max-h-[min(18rem,60vh)] overflow-hidden py-0.5">
          {items.map((item, index) => {
            const selected = index === selectedIndex
            return (
              <div
                key={item.key}
                role="option"
                aria-selected={selected}
                className={cn(
                  'flex h-6 items-center gap-1.5 px-2 text-xs',
                  selected ? 'bg-accent text-accent-foreground' : 'text-foreground'
                )}
              >
                <TabIcon item={item} />
                <span className="min-w-0 flex-1 truncate">{item.label}</span>
                {item.isDirty ? (
                  <span className="size-1.5 shrink-0 rounded-full bg-muted-foreground" />
                ) : null}
              </div>
            )
          })}
        </div>
      </div>
    </div>,
    document.body
  )
}
