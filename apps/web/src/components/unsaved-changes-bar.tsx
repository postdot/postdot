import { createContext, useContext, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

type ChangesBarProps = {
    readonly children: ReactNode
    readonly message: string
}

const ChangesBarActions = createContext<HTMLDivElement | null | undefined>(undefined)

export function UnsavedChangesBar({ children, message }: ChangesBarProps) {
    const actions = useContext(ChangesBarActions)
    if (actions !== undefined) return actions ? createPortal(children, actions) : null
    return <FixedChangesBar message={message}>{children}</FixedChangesBar>
}

export function UnsavedChangesGroup({ children, message }: ChangesBarProps) {
    const [actions, setActions] = useState<HTMLDivElement | null>(null)
    return (
        <ChangesBarActions.Provider value={actions}>
            {children}
            <FixedChangesBar message={message}>
                <div ref={setActions} data-unsaved-changes-actions className="contents" />
            </FixedChangesBar>
        </ChangesBarActions.Provider>
    )
}

function FixedChangesBar({ children, message }: ChangesBarProps) {
    const bar = useRef<HTMLDivElement>(null)
    const [height, setHeight] = useState(0)
    useLayoutEffect(() => {
        const element = bar.current
        if (!element) return
        const measure = () => {
            const next = element.getBoundingClientRect().height
            setHeight(next)
            if (next > 0)
                document.documentElement.style.setProperty(
                    '--studio-action-bar-height',
                    `${next}px`
                )
            else document.documentElement.style.removeProperty('--studio-action-bar-height')
        }
        const observer = new ResizeObserver(measure)
        observer.observe(element)
        measure()
        return () => {
            observer.disconnect()
            document.documentElement.style.removeProperty('--studio-action-bar-height')
        }
    }, [])

    // Float over the page column, not the sidebar, so the message lines up with the content.
    const [column, setColumn] = useState<{ left: number; width: number } | null>(null)
    useLayoutEffect(() => {
        const element = document.querySelector<HTMLElement>('[data-dashboard-scroll]')
        if (!element) return
        const measure = () => {
            const rect = element.getBoundingClientRect()
            setColumn({ left: rect.left, width: rect.width })
        }
        const observer = new ResizeObserver(measure)
        observer.observe(element)
        window.addEventListener('resize', measure)
        measure()
        return () => {
            observer.disconnect()
            window.removeEventListener('resize', measure)
        }
    }, [])

    return (
        <>
            {height > 0 ? <div aria-hidden="true" style={{ height }} /> : null}
            {createPortal(
                <div
                    ref={bar}
                    data-unsaved-changes-bar
                    data-unsaved-changes-visible={height > 0 ? true : undefined}
                    style={column ? { left: column.left, width: column.width } : undefined}
                    className="pointer-events-none fixed inset-x-0 bottom-0 z-30 px-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] sm:px-6">
                    <div className="pointer-events-auto mx-auto flex max-w-3xl flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-lg border bg-popover py-2.5 ps-4 pe-2.5 text-popover-foreground shadow-lg">
                        <p role="status" className="text-sm font-medium">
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
