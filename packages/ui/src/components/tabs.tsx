'use client'

import { Tabs as TabsPrimitive } from '@base-ui/react/tabs'
import { cva, type VariantProps } from 'class-variance-authority'
import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react'

import { cn } from '../lib/utils'

/** How much of the strip each edge fades over, and the room a tab keeps from it. */
const TABS_EDGE_FADE = '2.5rem'
const TABS_EDGE_FADE_PX = 40

function Tabs({ className, orientation = 'horizontal', ...props }: TabsPrimitive.Root.Props) {
    return (
        <TabsPrimitive.Root
            data-slot="tabs"
            data-orientation={orientation}
            className={cn('group/tabs flex gap-2 data-horizontal:flex-col', className)}
            {...props}
        />
    )
}

const tabsListVariants = cva(
    'group/tabs-list inline-flex w-fit items-center justify-center rounded-lg p-0.75 text-muted-foreground group-data-horizontal/tabs:h-8 group-data-horizontal/tabs:overflow-y-clip group-data-vertical/tabs:h-fit group-data-vertical/tabs:flex-col group-data-vertical/tabs:overflow-y-auto data-[variant=line]:rounded-none',
    {
        variants: {
            variant: {
                default: 'bg-muted',
                // Page tabs: they switch what the page shows and sit on one hairline. They keep
                // one row and pan sideways when the labels do not fit, so the active tab never
                // leaves its own underline behind on a second line (QA1B-2).
                // `scroll-snap-type` settles a pan on a tab's own edge instead of
                // leaving a label half under the fade (QA 0.8.0 S2).
                line: 'h-auto! w-full flex-nowrap justify-start gap-x-4 overflow-x-auto border-b border-border bg-transparent p-0 pb-px [scrollbar-width:none] [scroll-padding-inline-start:2.5rem] [scroll-snap-type:x_proximity] page-sm:gap-x-6 [&::-webkit-scrollbar]:hidden',
            },
        },
        defaultVariants: {
            variant: 'default',
        },
    }
)

interface TabsListFade {
    readonly end: boolean
    readonly rtl: boolean
    readonly start: boolean
}

function TabsList({
    className,
    style,
    variant = 'default',
    ...props
}: TabsPrimitive.List.Props & VariantProps<typeof tabsListVariants>) {
    const listRef = useRef<HTMLDivElement | null>(null)
    const [fade, setFade] = useState<TabsListFade>({ end: false, rtl: false, start: false })
    const measure = useCallback(() => {
        const list = listRef.current
        if (list === null) return
        const triggers = list.querySelectorAll('[data-slot="tabs-trigger"]')
        if (triggers.length === 0) return
        const box = list.getBoundingClientRect()
        const first = triggers[0]?.getBoundingClientRect()
        const last = triggers[triggers.length - 1]?.getBoundingClientRect()
        if (first === undefined || last === undefined) return
        const rtl = getComputedStyle(list).direction === 'rtl'
        // Inline start is the right edge in RTL: overflow there is content the
        // reader has already scrolled past, at the inline end is more to come.
        const start = rtl ? first.right > box.right + 1 : first.left < box.left - 1
        const end = rtl ? last.left < box.left - 1 : last.right > box.right + 1
        setFade(prev =>
            prev.start === start && prev.end === end && prev.rtl === rtl
                ? prev
                : { end, rtl, start }
        )
    }, [])
    const scrollActiveIntoView = useCallback(() => {
        const list = listRef.current
        if (list === null) return
        const active = list.querySelector('[data-active]')
        if (active === null) return
        const box = list.getBoundingClientRect()
        const activeBox = active.getBoundingClientRect()
        // The active tab lands fully inside the strip, count included, with the
        // same breathing room the edge fade draws. The scroller's inline-end
        // padding (below) lets even the last tab sit that far from the edge.
        const padding = TABS_EDGE_FADE_PX
        let delta = 0
        if (activeBox.left < box.left) delta = activeBox.left - box.left - padding
        else if (activeBox.right > box.right) delta = activeBox.right - box.right + padding
        if (delta !== 0) {
            try {
                list.scrollBy({ behavior: 'auto', left: delta })
            } catch {
                // A scroller without scrollBy (test DOMs) keeps its position.
            }
        }
        measure()
    }, [measure])
    useEffect(() => {
        if (variant !== 'line') return
        const list = listRef.current
        if (list === null) return
        let cancelled = false
        scrollActiveIntoView()
        // Tab widths move when the page font arrives, after the first layout:
        // re-check the active tab (and the fades) once fonts settle, so a cold
        // load on a far tab never leaves its count clipped at the edge (S2).
        void document.fonts?.ready.then(() => {
            if (!cancelled) scrollActiveIntoView()
        })
        const resizeObserver =
            typeof ResizeObserver === 'undefined'
                ? null
                : new ResizeObserver(() => {
                      scrollActiveIntoView()
                  })
        const observeTriggers = () => {
            if (resizeObserver === null) return
            resizeObserver.disconnect()
            resizeObserver.observe(list)
            list.querySelectorAll('[data-slot="tabs-trigger"]').forEach(trigger => {
                resizeObserver.observe(trigger)
            })
        }
        observeTriggers()
        const observer =
            typeof MutationObserver === 'undefined'
                ? null
                : new MutationObserver(() => {
                      observeTriggers()
                      scrollActiveIntoView()
                  })
        observer?.observe(list, {
            attributes: true,
            attributeFilter: ['data-active'],
            childList: true,
            subtree: true,
        })
        const onScroll = () => {
            measure()
        }
        list.addEventListener('scroll', onScroll, { passive: true })
        window.addEventListener('resize', onScroll)
        return () => {
            cancelled = true
            observer?.disconnect()
            resizeObserver?.disconnect()
            list.removeEventListener('scroll', onScroll)
            window.removeEventListener('resize', onScroll)
        }
    }, [measure, scrollActiveIntoView, variant])
    // The fade sits on the visual edge that hides more tabs: inline end before
    // scrolling, both edges once part-way through an RTL strip alike (S2). It is
    // wide enough to read as "more this way" on a phone, so a tab that only
    // partly fits ends in a visible fade rather than a cut label.
    const fadeLeft = fade.rtl ? fade.end : fade.start
    const fadeRight = fade.rtl ? fade.start : fade.end
    const fadeStyle: CSSProperties =
        variant === 'line' && (fade.start || fade.end)
            ? {
                  maskImage: `linear-gradient(to right, ${fadeLeft ? `transparent 0, black ${TABS_EDGE_FADE}` : 'black 0'}, ${fadeRight ? `black calc(100% - ${TABS_EDGE_FADE}), transparent 100%` : 'black 100%'})`,
                  WebkitMaskImage: `linear-gradient(to right, ${fadeLeft ? `transparent 0, black ${TABS_EDGE_FADE}` : 'black 0'}, ${fadeRight ? `black calc(100% - ${TABS_EDGE_FADE}), transparent 100%` : 'black 100%'})`,
              }
            : {}
    // A caller style may be a function of the list state; the fade and the
    // inline-end padding must merge into either form instead of spreading
    // over it. The padding is logical, so the last tab keeps its distance
    // from the edge in RTL as well (S2).
    const listStyle: TabsPrimitive.List.Props['style'] =
        variant === 'line'
            ? state => ({
                  paddingInlineEnd: TABS_EDGE_FADE,
                  ...fadeStyle,
                  ...(typeof style === 'function' ? style(state) : style),
              })
            : style
    return (
        <TabsPrimitive.List
            data-slot="tabs-list"
            data-variant={variant}
            ref={listRef}
            className={cn(tabsListVariants({ variant }), className)}
            style={listStyle}
            {...props}
        />
    )
}

function TabsTrigger({ className, ...props }: TabsPrimitive.Tab.Props) {
    return (
        <TabsPrimitive.Tab
            data-slot="tabs-trigger"
            className={cn(
                "relative inline-flex h-[calc(100%-1px)] flex-1 items-center justify-center gap-1.5 rounded-md border border-transparent px-1.5 py-0.5 text-sm font-medium whitespace-nowrap text-muted-foreground transition-[background-color,border-color,color,box-shadow] group-data-vertical/tabs:w-full group-data-vertical/tabs:justify-start hover:text-foreground focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-1 focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-50 has-data-[icon=inline-end]:pr-1 has-data-[icon=inline-start]:pl-1 aria-disabled:pointer-events-none aria-disabled:opacity-50 dark:hover:text-foreground group-data-[variant=default]/tabs-list:data-active:shadow-surface group-data-[variant=line]/tabs-list:data-active:shadow-none [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
                'group-data-[variant=line]/tabs-list:h-auto group-data-[variant=line]/tabs-list:flex-none group-data-[variant=line]/tabs-list:rounded-none group-data-[variant=line]/tabs-list:px-0 group-data-[variant=line]/tabs-list:pt-0 group-data-[variant=line]/tabs-list:pb-2.5 group-data-[variant=line]/tabs-list:data-active:text-foreground group-data-[variant=line]/tabs-list:after:bottom-[-1px]!',
                'group-data-[variant=line]/tabs-list:bg-transparent group-data-[variant=line]/tabs-list:data-active:bg-transparent dark:group-data-[variant=line]/tabs-list:data-active:border-transparent dark:group-data-[variant=line]/tabs-list:data-active:bg-transparent',
                'group-data-[variant=line]/tabs-list:[scroll-snap-align:start]',
                'data-active:bg-card data-active:text-foreground dark:data-active:border-input dark:data-active:bg-surface-selected dark:data-active:text-foreground',
                'after:absolute after:bg-foreground after:opacity-0 after:transition-opacity group-data-horizontal/tabs:after:inset-x-0 group-data-horizontal/tabs:after:-bottom-1.25 group-data-horizontal/tabs:after:h-0.5 group-data-vertical/tabs:after:inset-y-0 group-data-vertical/tabs:after:-right-1 group-data-vertical/tabs:after:w-0.5 group-data-[variant=line]/tabs-list:data-active:after:opacity-100',
                className
            )}
            {...props}
        />
    )
}

function TabsContent({ className, ...props }: TabsPrimitive.Panel.Props) {
    return (
        <TabsPrimitive.Panel
            data-slot="tabs-content"
            className={cn('flex-1 text-sm outline-none', className)}
            {...props}
        />
    )
}

export { Tabs, TabsList, TabsTrigger, TabsContent, tabsListVariants }
