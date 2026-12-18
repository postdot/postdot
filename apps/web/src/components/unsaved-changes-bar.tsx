import { Button } from '@postdot/ui/components/button'
import {
    createContext,
    useContext,
    useId,
    useLayoutEffect,
    useMemo,
    useRef,
    useState,
    type ReactNode,
} from 'react'
import { createPortal } from 'react-dom'

import * as m from '@/paraglide/messages.js'

type ChangesBarProps = {
    readonly children?: ReactNode
    readonly message: string
    /** A save failure shown inside the bar, where the person just clicked Save. */
    readonly error?: string | null
}

type SectionChanges = {
    readonly onSave: () => void
    readonly onDiscard?: () => void
    readonly pending?: boolean
    readonly error?: string | null
    /** False while the section's own input cannot be saved, so Save waits for it. */
    readonly canSave?: boolean
}

/** The first section error registered with the group bar, if any. */
export function barError(entries: readonly { readonly current: SectionChanges }[]): string | null {
    for (const entry of entries) {
        if (entry.current.error) return entry.current.error
    }
    return null
}

type ChangesGroup = {
    readonly register: (id: string, changes: { current: SectionChanges }) => () => void
    readonly refresh: () => void
}

/** Submits a form by id, running its validation, for a bar that sits outside the form. */
export function submitForm(id: string) {
    const form = document.getElementById(id)
    if (form instanceof HTMLFormElement) form.requestSubmit()
}

const ChangesGroupContext = createContext<ChangesGroup | undefined>(undefined)

/**
 * Keeps a section's save action on screen while it has unsaved changes. Inside an
 * UnsavedChangesGroup, a section that passes onSave joins the page's single bar instead, so a
 * page never shows one save button per card.
 */
export function UnsavedChangesBar({
    canSave,
    children,
    error,
    message,
    onSave,
    onDiscard,
    pending,
}: ChangesBarProps & Partial<SectionChanges>) {
    const group = useContext(ChangesGroupContext)
    const id = useId()
    const latest = useRef<SectionChanges>({ onSave: () => {}, onDiscard, pending, error, canSave })
    if (onSave) latest.current = { onSave, onDiscard, pending, error, canSave }
    const joined = group !== undefined && onSave !== undefined
    useLayoutEffect(() => {
        if (!joined || !group) return
        return group.register(id, latest)
    }, [group, id, joined])
    useLayoutEffect(() => {
        if (joined) group?.refresh()
    }, [group, joined, pending, error, canSave, onDiscard === undefined])
    if (joined) return null
    return (
        <FixedChangesBar error={error} message={message}>
            {onSave ? <ChangesActions entries={[latest]} /> : children}
        </FixedChangesBar>
    )
}

export function UnsavedChangesGroup({ children, message }: ChangesBarProps) {
    const sections = useRef(new Map<string, { current: SectionChanges }>())
    const [, setVersion] = useState(0)
    const group = useMemo<ChangesGroup>(
        () => ({
            register(id, changes) {
                sections.current.set(id, changes)
                setVersion(version => version + 1)
                return () => {
                    sections.current.delete(id)
                    setVersion(version => version + 1)
                }
            },
            refresh: () => setVersion(version => version + 1),
        }),
        []
    )
    const entries = [...sections.current.values()]
    return (
        <ChangesGroupContext.Provider value={group}>
            {children}
            {entries.length > 0 ? (
                <FixedChangesBar error={barError(entries)} message={message}>
                    <ChangesActions entries={entries} />
                </FixedChangesBar>
            ) : null}
        </ChangesGroupContext.Provider>
    )
}

/** One save and one discard for every section with unsaved changes. */
function ChangesActions({
    entries,
}: {
    readonly entries: readonly { readonly current: SectionChanges }[]
}) {
    // Read each section's latest handlers at click time: sections re-render without the bar.
    const pending = entries.some(entry => entry.current.pending)
    const blocked = entries.some(entry => entry.current.canSave === false)
    const discardable = entries.every(entry => entry.current.onDiscard)
    return (
        <>
            {discardable ? (
                <Button
                    type="button"
                    variant="ghost"
                    disabled={pending}
                    onClick={() => {
                        for (const entry of entries) entry.current.onDiscard?.()
                    }}>
                    {m.editor_discard_changes()}
                </Button>
            ) : null}
            <Button
                type="button"
                disabled={pending || blocked}
                onClick={() => {
                    for (const entry of entries) entry.current.onSave()
                }}>
                {m.common_save()}
            </Button>
        </>
    )
}

function FixedChangesBar({ children, error, message }: ChangesBarProps) {
    const bar = useRef<HTMLDivElement>(null)
    const [host, setHost] = useState<HTMLElement | null>(null)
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
    }, [host])

    // Float over the page column, not the sidebar, so the message lines up with the content.
    const [column, setColumn] = useState<{ left: number; width: number } | null>(null)
    useLayoutEffect(() => {
        const element = document.querySelector<HTMLElement>('[data-dashboard-scroll]')
        if (!element) return
        setHost(element)
        const measure = () => {
            const rect = element.getBoundingClientRect()
            setColumn({ left: rect.left, width: rect.width })
        }
        const observer = new ResizeObserver(measure)
        observer.observe(element)
        const panes = element.closest('[data-dashboard-panes]')
        const layout = new MutationObserver(measure)
        if (panes) layout.observe(panes, { attributes: true, attributeFilter: ['data-pane-side'] })
        window.addEventListener('resize', measure)
        measure()
        return () => {
            observer.disconnect()
            layout.disconnect()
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
                    className="pointer-events-none fixed inset-x-0 bottom-0 z-30 px-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] page-sm:px-6">
                    <div className="pointer-events-auto mx-auto max-w-3xl rounded-lg border bg-popover py-2.5 ps-4 pe-2.5 text-popover-foreground shadow-lg">
                        {error ? (
                            <p role="alert" className="pb-1.5 text-sm text-state-failed">
                                {error}
                            </p>
                        ) : null}
                        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
                            <p role="status" className="text-sm font-medium">
                                {message}
                            </p>
                            <div className="ms-auto flex flex-wrap items-center gap-2">
                                {children}
                            </div>
                        </div>
                    </div>
                </div>,
                host ?? document.body
            )}
        </>
    )
}
