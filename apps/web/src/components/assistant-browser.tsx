import { Button } from '@postdot/ui/components/button'
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogHeader,
    DialogTitle,
} from '@postdot/ui/components/dialog'
import { Input } from '@postdot/ui/components/input'
import { Label } from '@postdot/ui/components/label'
import { cn } from '@postdot/ui/lib/utils'
import { BotIcon } from '@solar-icons/react/linear/bot'
import { ClockCircleIcon } from '@solar-icons/react/linear/clock-circle'
import { GlobalIcon } from '@solar-icons/react/linear/global'
import { LockIcon } from '@solar-icons/react/linear/lock'
import { LockUnlockedIcon } from '@solar-icons/react/linear/lock-unlocked'
import { PauseCircleIcon } from '@solar-icons/react/linear/pause-circle'
import { UserCircleIcon } from '@solar-icons/react/linear/user-circle'
import { useQuery } from '@tanstack/react-query'
import { useEffect, useId, useMemo, useRef, useState } from 'react'

import {
    createBrowserInputQueue,
    formatLeaseTimeoutMinutes,
    formatOriginDisplay,
    getBrowserTabClientId,
    getStoredLeaseToken,
    setStoredLeaseToken,
    type BrowserFrameResponse,
} from '@/lib/assistant-browser-queue'
import * as m from '@/paraglide/messages.js'

const heartbeatIntervalMs = 20_000

class BrowserCommandError extends Error {
    constructor(
        message: string,
        readonly code?: string
    ) {
        super(message)
    }
}

async function command(
    projectId: string,
    profile: string,
    action: string,
    input: Record<string, unknown> = {},
    signal?: AbortSignal
): Promise<BrowserFrameResponse> {
    const response = await fetch('/api/assistant/browser', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ ...input, projectId, profile, action }),
        ...(signal ? { signal } : {}),
    })
    if (!response.ok) {
        const body = (await response.json().catch(() => ({}))) as {
            error?: string
            code?: string
        }
        throw new BrowserCommandError(body.error ?? m.assistant_browser_error(), body.code)
    }
    return (await response.json()) as BrowserFrameResponse
}

export function browserFrameRefetchInterval(status: 'error' | 'pending' | 'success') {
    return status === 'error' ? false : 1000
}

function errorCopy(error: unknown): string {
    if (error instanceof BrowserCommandError) {
        if (error.code === 'STALE_CLICK') return m.assistant_browser_stale_click()
        if (error.code === 'LEASE_HELD_BY_OTHER') return m.assistant_browser_other_tab_detail()
        if (error.code === 'BROWSER_PAUSED') return m.assistant_browser_paused_detail()
        if (error.code === 'CONVERSATION_BUSY') return m.assistant_browser_busy_detail()
    }
    return m.assistant_browser_error()
}

export function AssistantBrowser({
    conversationId,
    projectId,
}: {
    readonly conversationId?: string
    readonly projectId: string
}) {
    const [open, setOpen] = useState(false)
    return (
        <>
            <Button size="sm" variant="ghost" onClick={() => setOpen(true)}>
                <GlobalIcon aria-hidden="true" />
                {m.assistant_browser_title()}
            </Button>
            {open ? (
                <BrowserDialog
                    conversationId={conversationId}
                    projectId={projectId}
                    onClose={() => setOpen(false)}
                />
            ) : null}
        </>
    )
}

function BrowserDialog({
    conversationId,
    projectId,
    onClose,
}: {
    readonly conversationId?: string
    readonly projectId: string
    readonly onClose: () => void
}) {
    const [profile, setProfile] = useState('default')
    const [draftProfile, setDraftProfile] = useState('default')
    const [sessionOpen, setSessionOpen] = useState(false)
    const nameId = useId()
    return (
        <Dialog
            open
            onOpenChange={open => {
                if (!open) onClose()
            }}>
            <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-auto sm:max-w-4xl">
                <DialogHeader>
                    <div className="flex flex-wrap items-center justify-between gap-2 pr-8">
                        <div className="min-w-0">
                            <DialogTitle>{m.assistant_browser_title()}</DialogTitle>
                            <DialogDescription>
                                {m.assistant_browser_description()}
                            </DialogDescription>
                        </div>
                        <Button
                            size="sm"
                            variant="ghost"
                            type="button"
                            aria-expanded={sessionOpen}
                            onClick={() => setSessionOpen(current => !current)}>
                            {m.assistant_browser_change_session()} ({profile})
                        </Button>
                    </div>
                </DialogHeader>
                {sessionOpen ? (
                    <form
                        className="flex flex-wrap items-end gap-2 rounded-md border border-border bg-surface-raised p-3"
                        onSubmit={event => {
                            event.preventDefault()
                            const next = draftProfile.trim()
                            if (next && next !== profile) {
                                setProfile(next)
                            }
                            setSessionOpen(false)
                        }}>
                        <div className="grid grow gap-1.5">
                            <Label htmlFor={nameId}>{m.assistant_browser_session()}</Label>
                            <Input
                                id={nameId}
                                value={draftProfile}
                                onChange={event => setDraftProfile(event.target.value)}
                                pattern="[a-z0-9][a-z0-9\-]{0,39}"
                                required
                            />
                        </div>
                        <Button type="submit" size="sm" disabled={draftProfile.trim() === profile}>
                            {m.assistant_browser_watch()}
                        </Button>
                    </form>
                ) : null}
                <BrowserViewport
                    key={`${projectId}:${profile}`}
                    projectId={projectId}
                    profile={profile}
                    conversationId={conversationId}
                />
            </DialogContent>
        </Dialog>
    )
}

interface QueuedBrowserInput {
    readonly action: 'open' | 'click' | 'type' | 'press' | 'scroll'
    readonly input: Record<string, unknown>
}

function BrowserViewport({
    projectId,
    profile,
    conversationId,
}: {
    readonly projectId: string
    readonly profile: string
    readonly conversationId?: string
}) {
    const clientId = useMemo(() => getBrowserTabClientId(), [])
    const leaseKey = `${projectId}:${profile}`
    const [leaseToken, setLeaseToken] = useState<string | undefined>(() =>
        getStoredLeaseToken(leaseKey)
    )
    const [url, setUrl] = useState('')
    const [error, setError] = useState<string>()
    const [pending, setPending] = useState(false)
    const addressId = useId()
    const viewportRef = useRef<HTMLButtonElement>(null)
    const controlButtonRef = useRef<HTMLButtonElement>(null)
    const focusViewportOnTakeRef = useRef(false)
    const returnFocusOnReleaseRef = useRef(false)
    const leaseTokenRef = useRef(leaseToken)
    leaseTokenRef.current = leaseToken

    const frame = useQuery({
        queryKey: ['assistant-browser-frame', projectId, profile, clientId, conversationId ?? ''],
        queryFn: ({ signal }) =>
            command(
                projectId,
                profile,
                'screenshot',
                {
                    clientId,
                    ...(leaseTokenRef.current ? { leaseToken: leaseTokenRef.current } : {}),
                    ...(conversationId ? { conversationId } : {}),
                },
                signal
            ),
        refetchInterval: query => browserFrameRefetchInterval(query.state.status),
        gcTime: 0,
        retry: false,
    })

    const control = frame.data?.control
    const mode = control?.state ?? (frame.data?.taken ? 'taken' : 'assistant')
    const ownedByCaller =
        mode === 'taken' && (control ? control.ownedByCaller : frame.data?.taken === true)
    const heldByOtherTab = mode === 'taken' && !ownedByCaller
    const paused = mode === 'paused'
    const busyInOtherConversation =
        mode === 'assistant' && control?.busyInOtherConversation === true
    const timeoutMinutes = formatLeaseTimeoutMinutes(control?.leaseTimeoutMs)
    const originInfo = formatOriginDisplay(frame.data)

    const inputQueue = useMemo(
        () =>
            createBrowserInputQueue<QueuedBrowserInput>(
                async item => {
                    setError(undefined)
                    const activeToken = leaseTokenRef.current
                    await command(projectId, profile, item.action, {
                        ...item.input,
                        clientId,
                        ...(activeToken ? { leaseToken: activeToken } : {}),
                    })
                },
                err => {
                    setError(errorCopy(err))
                    void frame.refetch()
                }
            ),
        // eslint-disable-next-line react-hooks/exhaustive-deps -- queue resets only when profile or tab changes
        [projectId, profile, clientId]
    )

    useEffect(() => {
        return () => {
            inputQueue.clear()
        }
    }, [inputQueue])

    // Sync local stored lease token when the server reports this tab no longer owns control.
    useEffect(() => {
        if (!control) return
        if (control.state !== 'taken' || !control.ownedByCaller) {
            if (leaseToken !== undefined) {
                inputQueue.clear()
                setLeaseToken(undefined)
                setStoredLeaseToken(leaseKey, undefined)
                if (document.activeElement === viewportRef.current) {
                    controlButtonRef.current?.focus()
                }
            }
        }
    }, [control, inputQueue, leaseToken, leaseKey])

    // Move focus to the interactive viewport after React enables it on takeover.
    useEffect(() => {
        if (ownedByCaller && !pending && focusViewportOnTakeRef.current && viewportRef.current) {
            focusViewportOnTakeRef.current = false
            viewportRef.current.focus()
        }
    }, [ownedByCaller, pending, frame.data?.image])

    // Return focus to the control button after React commits release or resume.
    useEffect(() => {
        if (
            !ownedByCaller &&
            !pending &&
            returnFocusOnReleaseRef.current &&
            controlButtonRef.current
        ) {
            returnFocusOnReleaseRef.current = false
            controlButtonRef.current.focus()
        }
    }, [ownedByCaller, paused, pending])

    // Keep an active takeover lease alive while this Studio tab remains open.
    useEffect(() => {
        if (!ownedByCaller || !leaseToken) return
        const interval = window.setInterval(() => {
            void command(projectId, profile, 'heartbeat', { clientId, leaseToken }).catch(() => {
                void frame.refetch()
            })
        }, heartbeatIntervalMs)
        const releaseOnPageHide = () => {
            navigator.sendBeacon(
                '/api/assistant/browser',
                new Blob(
                    [
                        JSON.stringify({
                            profile,
                            action: 'release',
                            clientId,
                            leaseToken,
                        }),
                    ],
                    { type: 'application/json' }
                )
            )
        }
        window.addEventListener('pagehide', releaseOnPageHide)
        return () => {
            window.clearInterval(interval)
            window.removeEventListener('pagehide', releaseOnPageHide)
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps -- heartbeat follows lease ownership
    }, [ownedByCaller, leaseToken, projectId, profile, clientId])

    function enqueueInput(action: QueuedBrowserInput['action'], input: Record<string, unknown>) {
        if (!ownedByCaller) return
        void inputQueue.enqueue({ action, input }).catch(() => {})
    }

    async function handleTakeControl() {
        setPending(true)
        setError(undefined)
        try {
            const result = await command(projectId, profile, 'take', {
                clientId,
                ...(leaseToken ? { leaseToken } : {}),
            })
            if (result.leaseToken) {
                leaseTokenRef.current = result.leaseToken
                setLeaseToken(result.leaseToken)
                setStoredLeaseToken(leaseKey, result.leaseToken)
            }
            focusViewportOnTakeRef.current = true
            await frame.refetch()
        } catch (err) {
            focusViewportOnTakeRef.current = false
            setError(errorCopy(err))
            await frame.refetch()
        } finally {
            setPending(false)
        }
    }

    async function handleReturnControl() {
        setPending(true)
        setError(undefined)
        inputQueue.clear()
        try {
            await command(projectId, profile, 'release', {
                clientId,
                ...(leaseToken ? { leaseToken } : {}),
            })
            leaseTokenRef.current = undefined
            setLeaseToken(undefined)
            setStoredLeaseToken(leaseKey, undefined)
            returnFocusOnReleaseRef.current = true
            await frame.refetch()
        } catch (err) {
            returnFocusOnReleaseRef.current = false
            setError(errorCopy(err))
            await frame.refetch()
        } finally {
            setPending(false)
        }
    }

    async function handleResumeAssistant() {
        setPending(true)
        setError(undefined)
        try {
            await command(projectId, profile, 'resume', { clientId })
            returnFocusOnReleaseRef.current = true
            await frame.refetch()
        } catch (err) {
            returnFocusOnReleaseRef.current = false
            setError(errorCopy(err))
            await frame.refetch()
        } finally {
            setPending(false)
        }
    }

    const statusIcon = ownedByCaller ? (
        <UserCircleIcon aria-hidden="true" className="size-4 shrink-0" />
    ) : heldByOtherTab ? (
        <LockIcon aria-hidden="true" className="size-4 shrink-0" />
    ) : paused ? (
        <PauseCircleIcon
            aria-hidden="true"
            className="size-4 shrink-0 text-[var(--state-attention)]"
        />
    ) : busyInOtherConversation ? (
        <ClockCircleIcon
            aria-hidden="true"
            className="size-4 shrink-0 text-[var(--state-attention)]"
        />
    ) : (
        <BotIcon aria-hidden="true" className="size-4 shrink-0" />
    )

    const statusLabel = ownedByCaller
        ? m.assistant_browser_state_taken()
        : heldByOtherTab
          ? m.assistant_browser_state_other_tab()
          : paused
            ? m.assistant_browser_state_paused()
            : busyInOtherConversation
              ? m.assistant_browser_state_busy()
              : m.assistant_browser_state_assistant()

    const statusDetail = ownedByCaller
        ? m.assistant_browser_timeout_hint({ minutes: String(timeoutMinutes) })
        : heldByOtherTab
          ? m.assistant_browser_other_tab_detail()
          : paused
            ? m.assistant_browser_paused_detail()
            : busyInOtherConversation
              ? m.assistant_browser_busy_detail()
              : undefined

    const securityLabel =
        originInfo.security === 'https'
            ? m.assistant_browser_security_https()
            : originInfo.security === 'http'
              ? m.assistant_browser_security_http()
              : m.assistant_browser_security_other()

    return (
        <div className="grid min-w-0 gap-3">
            {/* Control status strip: raised surface with a 1px border */}
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-border bg-surface-raised px-3 py-2.5">
                <div className="flex min-w-0 items-start gap-2.5" role="status" aria-live="polite">
                    <span className="mt-0.5 text-muted-foreground">{statusIcon}</span>
                    <div className="min-w-0">
                        <p className="text-sm font-medium text-foreground">{statusLabel}</p>
                        {statusDetail ? (
                            <p className="text-xs text-muted-foreground">{statusDetail}</p>
                        ) : null}
                    </div>
                </div>
                <div className="flex shrink-0 flex-wrap items-center gap-2">
                    {paused ? (
                        <>
                            <Button
                                ref={controlButtonRef}
                                size="sm"
                                variant="secondary"
                                type="button"
                                disabled={pending || frame.isPending}
                                onClick={() => void handleResumeAssistant()}>
                                {m.assistant_browser_resume()}
                            </Button>
                            <Button
                                size="sm"
                                type="button"
                                disabled={pending || frame.isPending}
                                onClick={() => void handleTakeControl()}>
                                {m.assistant_browser_take()}
                            </Button>
                        </>
                    ) : ownedByCaller ? (
                        <Button
                            ref={controlButtonRef}
                            size="sm"
                            type="button"
                            disabled={pending || frame.isPending}
                            onClick={() => void handleReturnControl()}>
                            {m.assistant_browser_return()}
                        </Button>
                    ) : (
                        <Button
                            ref={controlButtonRef}
                            size="sm"
                            variant="secondary"
                            type="button"
                            disabled={pending || frame.isPending || heldByOtherTab}
                            onClick={() => void handleTakeControl()}>
                            {m.assistant_browser_take()}
                        </Button>
                    )}
                </div>
            </div>

            {/* Authoritative origin bar: always populated from sidecar page.url(), never page content */}
            <div
                aria-label={m.assistant_browser_origin_label()}
                className="flex min-w-0 items-center justify-between gap-2 rounded-md border border-border bg-surface-raised px-3 py-2 text-xs">
                <div className="flex min-w-0 items-center gap-2">
                    {originInfo.security === 'https' ? (
                        <LockIcon
                            aria-hidden="true"
                            className="size-3.5 shrink-0 text-muted-foreground"
                        />
                    ) : originInfo.security === 'http' ? (
                        <LockUnlockedIcon
                            aria-hidden="true"
                            className="size-3.5 shrink-0 text-[var(--state-attention)]"
                        />
                    ) : (
                        <GlobalIcon
                            aria-hidden="true"
                            className="size-3.5 shrink-0 text-muted-foreground"
                        />
                    )}
                    <span className="truncate font-medium text-foreground">
                        {originInfo.origin}
                    </span>
                </div>
                <span
                    className={cn(
                        'shrink-0',
                        originInfo.security === 'http'
                            ? 'font-medium text-[var(--state-attention)]'
                            : 'text-muted-foreground'
                    )}>
                    {securityLabel}
                </span>
            </div>

            {/* Address bar disclosed only while the user holds control */}
            {ownedByCaller ? (
                <form
                    className="flex flex-wrap items-end gap-2"
                    onSubmit={event => {
                        event.preventDefault()
                        if (!url.trim()) return
                        enqueueInput('open', { url: url.trim() })
                    }}>
                    <div className="grid grow gap-1.5">
                        <Label htmlFor={addressId}>{m.assistant_browser_address()}</Label>
                        <Input
                            type="url"
                            required
                            id={addressId}
                            value={url}
                            onChange={event => setUrl(event.target.value)}
                        />
                    </div>
                    <Button type="submit" variant="secondary">
                        {m.assistant_browser_go()}
                    </Button>
                </form>
            ) : null}

            {frame.isPending ? <p role="status">{m.common_loading()}</p> : null}
            {error || frame.isError ? (
                <div className="flex flex-wrap items-center gap-2">
                    <p role="alert" className="text-sm text-destructive">
                        {error ?? m.assistant_browser_error()}
                    </p>
                    {frame.isError ? (
                        <Button
                            size="sm"
                            variant="secondary"
                            type="button"
                            onClick={() => void frame.refetch()}>
                            {m.common_retry()}
                        </Button>
                    ) : null}
                </div>
            ) : null}

            {frame.data?.image ? (
                <div className="grid min-w-0 gap-1.5">
                    <button
                        ref={viewportRef}
                        type="button"
                        className="block min-w-0 overflow-hidden rounded-md bg-surface-raised text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        aria-label={m.assistant_browser_page()}
                        disabled={!ownedByCaller}
                        onKeyDown={event => {
                            if (
                                event.key === 'Tab' ||
                                event.key === 'Escape' ||
                                event.metaKey ||
                                event.ctrlKey ||
                                event.altKey
                            )
                                return
                            event.preventDefault()
                            enqueueInput('press', {
                                key: event.key === ' ' ? 'Space' : event.key,
                            })
                        }}
                        onPaste={event => {
                            event.preventDefault()
                            const text = event.clipboardData.getData('text')
                            if (text) enqueueInput('type', { text })
                        }}
                        onWheel={event => {
                            enqueueInput('scroll', { delta: event.deltaY })
                        }}
                        onClick={event => {
                            if (event.detail === 0) return
                            const image = event.currentTarget.querySelector('img')
                            if (!image || image.naturalWidth === 0 || image.naturalHeight === 0)
                                return
                            const bounds = image.getBoundingClientRect()
                            if (bounds.width === 0 || bounds.height === 0) return
                            enqueueInput('click', {
                                x:
                                    ((event.clientX - bounds.left) * image.naturalWidth) /
                                    bounds.width,
                                y:
                                    ((event.clientY - bounds.top) * image.naturalHeight) /
                                    bounds.height,
                                expectedOrigin: originInfo.origin,
                            })
                        }}>
                        <img
                            alt=""
                            className="block h-auto w-full"
                            src={`data:image/jpeg;base64,${frame.data.image}`}
                        />
                    </button>
                    {ownedByCaller ? (
                        <p className="text-xs text-muted-foreground">
                            {m.assistant_browser_keyboard_hint()}{' '}
                            <a
                                className="text-link underline underline-offset-2"
                                href="https://postdot.app/docs/assistant#publish-to-your-blog-with-the-browser-labs"
                                rel="noreferrer"
                                target="_blank">
                                {m.assistant_browser_keyboard_hint_link()}
                            </a>
                        </p>
                    ) : null}
                </div>
            ) : null}
        </div>
    )
}
