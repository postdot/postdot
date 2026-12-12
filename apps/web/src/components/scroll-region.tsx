import { cn } from '@postdot/ui/lib/utils'
import { useEffect, useRef, useState, type ReactNode } from 'react'

/**
 * A bounded scroll region with a fade at its bottom edge while more content
 * hides below, so a tall dialog never ends in a half-clipped row with no sign
 * that it scrolls. The fade takes the surface colour behind the region.
 */
export function ScrollRegion({
    children,
    className,
    fadeClassName = 'from-surface-raised',
    rootClassName,
}: {
    readonly children: ReactNode
    /** Classes for the scrolling element itself (height bounds, padding, grid). */
    readonly className?: string
    readonly fadeClassName?: string
    readonly rootClassName?: string
}) {
    const ref = useRef<HTMLDivElement>(null)
    const [canScrollDown, setCanScrollDown] = useState(false)

    useEffect(() => {
        const element = ref.current
        if (!element) return
        const update = () =>
            setCanScrollDown(element.scrollTop + element.clientHeight < element.scrollHeight - 1)
        update()
        const observer = new ResizeObserver(update)
        observer.observe(element)
        if (element.firstElementChild instanceof HTMLElement)
            observer.observe(element.firstElementChild)
        element.addEventListener('scroll', update, { passive: true })
        return () => {
            observer.disconnect()
            element.removeEventListener('scroll', update)
        }
    }, [])

    return (
        <div className={cn('relative min-w-0', rootClassName)}>
            <div ref={ref} className={cn('overflow-y-auto overscroll-contain', className)}>
                {children}
            </div>
            {canScrollDown ? (
                <div
                    aria-hidden="true"
                    className={cn(
                        'pointer-events-none absolute inset-x-0 bottom-0 h-8 bg-gradient-to-t to-transparent',
                        fadeClassName
                    )}
                />
            ) : null}
        </div>
    )
}
