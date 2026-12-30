import { Button } from '@postdot/ui/components/button'
import { IconButton } from '@postdot/ui/components/icon-button'
import { BotIcon } from '@solar-icons/react/linear/bot'
import { CloseIcon } from '@solar-icons/react/linear/close'
import { TransferHorizontalIcon } from '@solar-icons/react/linear/transfer-horizontal'
import { Widget2Icon } from '@solar-icons/react/linear/widget-2'
import { useLayoutEffect, useState, type RefObject } from 'react'

import { useAssistantWorkspace } from '@/components/assistant-workspace-context'
import {
    clampConversationPane,
    clampPaneWidth,
    conversationPaneLimits,
    paneLimits,
} from '@/lib/assistant-layout'
import { formatMessageNumber } from '@/lib/message-number'
import * as m from '@/paraglide/messages.js'

const modeClass =
    'relative z-10 flex-1 text-muted-foreground transition-colors duration-(--duration-fast) hover:bg-transparent hover:text-foreground/80 aria-pressed:bg-transparent aria-pressed:text-foreground'

const compactModeClass =
    'relative text-muted-foreground hover:text-foreground aria-pressed:bg-background aria-pressed:text-foreground aria-pressed:shadow-surface'

export function AssistantModeSwitch() {
    const workspace = useAssistantWorkspace()
    const assistantSelected = workspace.assistant && !workspace.phonePage
    const approvals = workspace.state.approvals.length
    return (
        <div className="relative grid grid-cols-2 rounded-lg bg-muted p-0.75 group-data-[collapsible=icon]:hidden md:mx-3 md:mb-2">
            <span
                aria-hidden="true"
                className={`pointer-events-none absolute inset-y-0.75 start-0.75 w-[calc(50%-0.1875rem)] rounded-md bg-background shadow-surface transition-transform duration-200 ease-(--ease-out-quart) ${
                    assistantSelected
                        ? 'translate-x-full rtl:-translate-x-full'
                        : 'translate-x-0'
                }`}
            />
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
                        ? m.assistant_pending_approvals({ count: formatMessageNumber(approvals) })
                        : undefined
                }
                aria-pressed={assistantSelected}
                className={modeClass}
                variant="ghost"
                size="sm"
                onClick={workspace.showAssistant}>
                {m.assistant_title()}
                {approvals > 0 && workspace.mobile && (
                    <span className="rounded-md bg-muted px-1.5 tabular-nums" aria-hidden="true">
                        {approvals}
                    </span>
                )}
            </Button>
        </div>
    )
}

/** The same choice in the header of a very narrow Studio, beside the project. */
export function CompactAssistantModeSwitch() {
    const workspace = useAssistantWorkspace()
    const assistantSelected = workspace.assistant && !workspace.phonePage
    const approvals = workspace.state.approvals.length
    return (
        <div className="flex shrink-0 rounded-md bg-muted p-0.5">
            <IconButton
                label={m.release_studio()}
                aria-pressed={!assistantSelected}
                className={compactModeClass}
                variant="ghost"
                size="icon-sm"
                onClick={() => void workspace.showStudio()}>
                <Widget2Icon aria-hidden="true" />
            </IconButton>
            <IconButton
                label={
                    approvals === 0
                        ? m.assistant_title()
                        : `${m.assistant_title()}. ${m.assistant_pending_approvals({ count: formatMessageNumber(approvals) })}`
                }
                aria-pressed={assistantSelected}
                className={compactModeClass}
                variant="ghost"
                size="icon-sm"
                onClick={workspace.showAssistant}>
                <BotIcon aria-hidden="true" />
                {approvals > 0 && (
                    <span
                        aria-hidden="true"
                        className="absolute end-1 top-1 size-1.5 rounded-full bg-primary"
                    />
                )}
            </IconButton>
        </div>
    )
}

export function CollapsedAssistantModeSwitch() {
    const workspace = useAssistantWorkspace()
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
                <BotIcon aria-hidden="true" />
            </IconButton>
        </div>
    )
}

export function AssistantLauncher({
    onOpen,
    ref,
}: {
    readonly onOpen: () => void
    readonly ref: RefObject<HTMLButtonElement | null>
}) {
    const { state, working } = useAssistantWorkspace()
    const count = state.approvals.length
    const label = [
        m.assistant_open(),
        working ? m.assistant_working() : '',
        count ? m.assistant_pending_approvals({ count: formatMessageNumber(count) }) : '',
    ]
        .filter(Boolean)
        .join('. ')
    return (
        <IconButton
            data-assistant-launcher
            ref={ref}
            label={label}
            onClick={onOpen}
            size="icon-lg"
            className="fixed end-[max(1rem,env(safe-area-inset-left),env(safe-area-inset-right))] bottom-[max(1rem,env(safe-area-inset-bottom))] z-20 size-11 rounded-md bg-action text-action-foreground shadow-overlay hover:bg-action/90 hover:text-action-foreground">
            <BotIcon aria-hidden="true" className="size-5" />
            {working ? (
                <span
                    aria-hidden="true"
                    data-assistant-running-indicator="true"
                    className="pointer-events-none absolute top-0 left-0 size-2.5 rounded-full bg-primary ring-2 ring-surface-background"
                />
            ) : null}
            {count > 0 ? (
                <span
                    aria-hidden="true"
                    className="pointer-events-none absolute -top-1 -right-1 min-w-4 rounded-[5px] bg-highlight px-1 text-center text-xs font-bold text-highlight-foreground ring-2 ring-surface-background tabular-nums">
                    {count}
                </span>
            ) : null}
        </IconButton>
    )
}

export function AssistantWorkspaceStatus() {
    const { state, working } = useAssistantWorkspace()
    const count = state.approvals.length
    return (
        <div role="status" className="sr-only">
            {[
                working ? m.assistant_working() : '',
                m.assistant_pending_approvals({ count: formatMessageNumber(count) }),
            ]
                .filter(Boolean)
                .join(' ')}
        </div>
    )
}

export function AssistantPaneControls({ onCollapse }: { readonly onCollapse: () => void }) {
    const workspace = useAssistantWorkspace()
    if (workspace.split) {
        return (
            <>
                <IconButton
                    label={m.assistant_swap_sides()}
                    variant="ghost"
                    size="icon-sm"
                    onClick={() =>
                        workspace.updatePreferences({
                            ...workspace.preferences,
                            side: workspace.preferences.side === 'left' ? 'right' : 'left',
                        })
                    }>
                    <TransferHorizontalIcon aria-hidden="true" />
                </IconButton>
                <IconButton
                    label={m.assistant_close_page()}
                    variant="ghost"
                    size="icon-sm"
                    onClick={workspace.closeBeside}>
                    <CloseIcon aria-hidden="true" />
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
                onClick={onCollapse}>
                <CloseIcon aria-hidden="true" />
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
            <div className="my-auto h-8 w-0.5 rounded-full bg-muted-foreground/40 group-hover:bg-primary" />
        </div>
    )
}

/** Resizes the conversation beside a Studio page; the page takes the remaining width. */
export function AssistantPaneSeparator({
    frame,
    available,
    width,
}: {
    readonly frame: RefObject<HTMLDivElement | null>
    readonly available: number
    readonly width: number
}) {
    const workspace = useAssistantWorkspace()
    const { minimum, maximum } = conversationPaneLimits(available)
    function resize(value: number) {
        if (available <= 0) return
        workspace.updatePreferences({
            ...workspace.preferences,
            paneWidth: Math.round(clampConversationPane(value, available)),
        })
    }
    return (
        <div
            role="separator"
            tabIndex={0}
            aria-label={m.assistant_resize_pane()}
            aria-controls="assistant-conversation-pane"
            aria-orientation="vertical"
            aria-valuemin={minimum}
            aria-valuemax={maximum}
            aria-valuenow={Math.round(width)}
            className="group flex w-2 shrink-0 cursor-col-resize touch-none items-stretch justify-center bg-surface-canvas focus-visible:outline-2 focus-visible:outline-primary"
            onKeyDown={event => {
                const sizes: Record<string, number> = {
                    ArrowLeft: width + 24,
                    ArrowRight: width - 24,
                    Home: maximum,
                    End: minimum,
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
                resize(rect.right - event.clientX - halfDivider)
            }}>
            <div className="my-auto h-8 w-0.5 rounded-full bg-muted-foreground/40 group-hover:bg-primary" />
        </div>
    )
}
