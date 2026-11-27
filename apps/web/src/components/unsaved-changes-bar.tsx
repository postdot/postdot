import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

export function UnsavedChangesBar({
    children,
    message,
}: {
    readonly children: ReactNode
    readonly message: string
}) {
    const bar = useRef<HTMLDivElement>(null)
    const [height, setHeight] = useState(0)
    useLayoutEffect(() => {
        const element = bar.current
        if (!element) return
        const measure = () => {
            const next = element.getBoundingClientRect().height
            setHeight(next)
            document.documentElement.style.setProperty('--studio-action-bar-height', `${next}px`)
        }
        const observer = new ResizeObserver(measure)
        observer.observe(element)
        measure()
        return () => {
            observer.disconnect()
            document.documentElement.style.removeProperty('--studio-action-bar-height')
        }
    }, [])

    return (
        <>
            <div aria-hidden="true" style={{ height }} />
            {createPortal(
                <div
                    ref={bar}
                    data-unsaved-changes-bar
                    className="fixed inset-x-0 bottom-0 z-30 border-t bg-background px-4 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] shadow-lg sm:px-6">
                    <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3">
                        <p role="status" className="text-sm">
                            {message}
                        </p>
                        <div className="ms-auto flex flex-wrap items-center gap-2">{children}</div>
                    </div>
                </div>,
                document.body
            )}
        </>
    )
}
