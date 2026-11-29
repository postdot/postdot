import { Button } from '@postdot/ui/components/button'
import { IconButton } from '@postdot/ui/components/icon-button'
import { CloseCircleIcon } from '@solar-icons/react/linear/close-circle'
import { StarsIcon } from '@solar-icons/react/linear/stars'
import { Widget2Icon } from '@solar-icons/react/linear/widget-2'
import { useLayoutEffect, useState, type RefObject } from 'react'

import { useAssistantWorkspace } from '@/components/assistant-workspace-context'
import { clampPaneWidth, paneLimits } from '@/lib/assistant-layout'
import * as m from '@/paraglide/messages.js'

const modeClass =
    'flex-1 text-muted-foreground hover:bg-transparent aria-pressed:bg-background aria-pressed:text-foreground aria-pressed:shadow-surface'

export function AssistantModeSwitch() {
    const workspace = useAssistantWorkspace()
    if (!workspace.enabled) return null
    const assistantSelected = workspace.assistant && !workspace.phonePage
    const approvals = workspace.state.approvals.length
    return (
        <div className="flex gap-0.5 rounded-lg bg-muted p-0.75 group-data-[collapsible=icon]:hidden md:mx-3 md:mb-2">
            <Button
                aria-pressed={!assistantSelected}
                className={modeClass}
                variant="ghost"
                size="sm"
                onClick={() => void workspace.showStudio()}>
                {m.release_studio()}
            </Button>
            <Button
                aria-label={m.assistant_title()}
                aria-description={
                    approvals > 0 && workspace.mobile
                        ? m.assistant_pending_approvals({ count: approvals })
                        : undefined
                }
                aria-pressed={assistantSelected}
                className={modeClass}
                variant="ghost"
                size="sm"
                onClick={workspace.showAssistant}>
                {m.assistant_title()}
                {approvals > 0 && workspace.mobile && (
                    <span className="rounded-full bg-muted px-1.5 tabular-nums" aria-hidden="true">
                        {approvals}
                    </span>
                )}
            </Button>
        </div>
    )
}

export function CollapsedAssistantModeSwitch() {
    const workspace = useAssistantWorkspace()
    if (!workspace.enabled) return null
    return (
        <div className="hidden flex-col items-center gap-1 pb-2 group-data-[collapsible=icon]:flex">
            <IconButton
                label={m.release_studio()}
                aria-pressed={!workspace.assistant}
                variant={workspace.assistant ? 'ghost' : 'secondary'}
                size="icon-sm"
                onClick={() => void workspace.showStudio()}>
                <Widget2Icon aria-hidden="true" />
            </IconButton>
            <IconButton
                label={m.assistant_title()}
                aria-pressed={workspace.assistant}
                variant={workspace.assistant ? 'secondary' : 'ghost'}
                size="icon-sm"
                onClick={workspace.showAssistant}>
                <StarsIcon aria-hidden="true" />
            </IconButton>
        </div>
    )
}

export function AssistantRail() {
    const workspace = useAssistantWorkspace()
    const count = workspace.state.approvals.length
    const label = [
        m.assistant_open(),
        workspace.state.running ? m.assistant_working() : '',
        count ? m.assistant_pending_approvals({ count }) : '',
    ]
        .filter(Boolean)
        .join('. ')
    return (
        <aside
            aria-label={m.assistant_title()}
            className="w-10 shrink-0 border-l bg-surface-raised">
            <div className="sticky top-14 flex flex-col items-center gap-2 py-2">
                <IconButton
                    label={label}
                    onClick={workspace.togglePane}
                    variant="ghost"
                    size="icon-sm">
                    <StarsIcon aria-hidden="true" />
                </IconButton>
                <div role="status" className="flex flex-col items-center gap-2 text-xs">
                    {workspace.state.running && (
                        <span
                            aria-label={m.assistant_working()}
                            className="size-2 rounded-full bg-primary"
                        />
                    )}
                    {count > 0 && (
                        <span
                            aria-label={m.assistant_pending_approvals({ count })}
                            className="rounded-full bg-muted px-1.5 tabular-nums">
                            {count}
                        </span>
                    )}
                </div>
            </div>
        </aside>
    )
}

export function AssistantPaneControls() {
    const workspace = useAssistantWorkspace()
    if (workspace.split) {
        return (
            <>
                <Button
                    size="sm"
                    variant="ghost"
                    onClick={() =>
                        workspace.updatePreferences({
                            ...workspace.preferences,
                            side: workspace.preferences.side === 'left' ? 'right' : 'left',
                        })
                    }>
                    {m.assistant_swap_sides()}
                </Button>
                <IconButton
                    label={m.assistant_close_page()}
                    variant="ghost"
                    size="icon-sm"
                    onClick={workspace.closeBeside}>
                    <CloseCircleIcon aria-hidden="true" />
                </IconButton>
            </>
        )
    }
    if (!workspace.assistant) {
        return (
            <IconButton
                label={m.assistant_collapse()}
                variant="ghost"
                size="icon-sm"
                onClick={workspace.togglePane}>
                <CloseCircleIcon aria-hidden="true" />
            </IconButton>
        )
    }
    return null
}

export function useAssistantFrameWidth(
    frame: RefObject<HTMLDivElement | null>,
    separator: RefObject<HTMLDivElement | null>,
    active: boolean
) {
    const [width, setWidth] = useState(0)
    useLayoutEffect(() => {
        const element = frame.current
        const divider = separator.current
        if (!active || !element || !divider) return
        const measure = () => {
            setWidth(
                Math.max(
                    0,
                    element.getBoundingClientRect().width - divider.getBoundingClientRect().width
                )
            )
        }
        const observer = new ResizeObserver(measure)
        observer.observe(element)
        observer.observe(divider)
        measure()
        return () => observer.disconnect()
    }, [frame, separator, active])
    return width
}

export function AssistantSeparator({
    frame,
    available,
    width,
}: {
    readonly frame: RefObject<HTMLDivElement | null>
    readonly available: number
    readonly width: number
}) {
    const workspace = useAssistantWorkspace()
    const { side } = workspace.preferences
    const { minimum, maximum } = paneLimits(available)
    const pageOnLeft = side === 'left'
    function resize(value: number) {
        if (available <= 0) return
        workspace.updatePreferences({
            side,
            fraction: clampPaneWidth(value, available) / available,
        })
    }
    return (
        <div
            role="separator"
            tabIndex={0}
            aria-label={m.assistant_resize_page()}
            aria-controls="assistant-studio-page"
            aria-orientation="vertical"
            aria-valuemin={minimum}
            aria-valuemax={maximum}
            aria-valuenow={Math.round(width)}
            className="group flex w-2 shrink-0 cursor-col-resize touch-none items-stretch justify-center bg-surface-canvas focus-visible:outline-2 focus-visible:outline-primary"
            onKeyDown={event => {
                const step = pageOnLeft ? 24 : -24
                const sizes: Record<string, number> = {
                    ArrowLeft: width - step,
                    ArrowRight: width + step,
                    Home: minimum,
                    End: maximum,
                }
                const next = sizes[event.key]
                if (next === undefined) return
                event.preventDefault()
                resize(next)
            }}
            onPointerDown={event => {
                if (event.button !== 0) return
                event.currentTarget.setPointerCapture(event.pointerId)
                event.currentTarget.focus()
            }}
            onPointerMove={event => {
                if (!event.currentTarget.hasPointerCapture(event.pointerId)) return
                const rect = frame.current?.getBoundingClientRect()
                if (!rect) return
                const halfDivider = event.currentTarget.getBoundingClientRect().width / 2
                const distance = pageOnLeft ? event.clientX - rect.left : rect.right - event.clientX
                resize(distance - halfDivider)
            }}>
            <div className="w-px bg-border group-hover:bg-primary" />
        </div>
    )
}
