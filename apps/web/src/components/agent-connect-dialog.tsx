import { Alert, AlertDescription, AlertTitle } from '@postdot/ui/components/alert'
import { Button } from '@postdot/ui/components/button'
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from '@postdot/ui/components/dialog'
import { Switch } from '@postdot/ui/components/switch'
import { Tabs, TabsList, TabsTrigger } from '@postdot/ui/components/tabs'
import { toast } from '@postdot/ui/components/toast'
import { AltArrowDownIcon } from '@solar-icons/react/linear/alt-arrow-down'
import { CheckIcon } from '@solar-icons/react/linear/check'
import { EyeIcon } from '@solar-icons/react/linear/eye'
import { EyeClosedIcon } from '@solar-icons/react/linear/eye-closed'
import { InfoCircleIcon } from '@solar-icons/react/linear/info-circle'
import { RefreshIcon } from '@solar-icons/react/linear/refresh'
import { useEffect, useRef, useState, type KeyboardEvent } from 'react'

import { ActionTooltip } from '@/components/action-tooltip'
import type { PendingAgentConnection } from '@/components/agent-connect'
import { AgentMark } from '@/components/agent-marks'
import { ScrollRegion } from '@/components/scroll-region'
import { CopyButton, CopyableSecretBox } from '@/components/secret-box'
import {
    agentDisplayName,
    agentIds,
    agentSupportsOAuthSignIn,
    buildAgentPrompt,
    maskedAgentPrompt,
    oauthPasteText,
    quickStartKeyName,
    type AgentId,
} from '@/lib/agent-connect-prompts'
import { api, formatApiError, type UserApiKeyCapability } from '@/lib/api'
import { getBrowserTimeZone } from '@/lib/date-time'
import { buildDocsUrl, DOCS_PATHS } from '@/lib/docs-links'
import { formatTime } from '@/lib/format'
import { useLanguage } from '@/lib/i18n'
import { isRtlDocument } from '@/lib/locale-direction'
import { formatMessageNumber } from '@/lib/message-number'
import { createUserRealtimeClient } from '@/lib/project-realtime'
import * as m from '@/paraglide/messages.js'

const guideUrl = buildDocsUrl(DOCS_PATHS.connectYourAgent)
const draftCapabilities: UserApiKeyCapability[] = ['project:read', 'publication:manage']

/** Products keep their name; only "Other" is a word to translate. */
function agentLabel(agent: AgentId): string {
    return agent === 'other' ? m.memory_topic_other() : agentDisplayName(agent)
}

function StepIndicator({ connected, step }: { readonly connected: boolean; readonly step: Step }) {
    useLanguage()
    const labels = [
        m.agent_connect_steps_choose(),
        m.agent_connect_copy_prompt(),
        m.agent_connect_steps_connected(),
    ]
    return (
        <ol className="flex w-full min-w-0 items-center gap-2 sm:gap-3">
            {labels.map((label, index) => {
                const number = (index + 1) as Step
                const done = number < step || (number === 3 && connected)
                const current = number === step && !done
                return (
                    <li key={label} className="flex min-w-0 items-center gap-2 sm:gap-3">
                        {index > 0 ? (
                            <span
                                aria-hidden="true"
                                className="h-px w-3 shrink-0 bg-border sm:w-6"
                            />
                        ) : null}
                        <span
                            aria-hidden="true"
                            className={`flex size-6 shrink-0 items-center justify-center rounded-full text-xs font-medium ${
                                done
                                    ? 'bg-surface-selected text-foreground'
                                    : current
                                      ? 'bg-primary text-primary-foreground'
                                      : 'bg-secondary text-muted-foreground'
                            }`}>
                            {done ? (
                                <CheckIcon className="size-3.5" />
                            ) : (
                                formatMessageNumber(number)
                            )}
                        </span>
                        <span
                            aria-current={current ? 'step' : undefined}
                            className={`min-w-0 truncate text-xs sm:text-sm ${
                                current ? '' : 'max-sm:hidden'
                            } ${current || done ? 'font-medium' : 'text-muted-foreground'}`}>
                            {label}
                        </span>
                    </li>
                )
            })}
        </ol>
    )
}

/** One assistant tile. The selected tile carries a ring and a check. */
export function AgentChoiceTile({
    agent,
    onSelect,
    selected,
    tabIndex,
}: {
    readonly agent: AgentId
    readonly onSelect: (agent: AgentId) => void
    readonly selected: boolean
    readonly tabIndex: number
}) {
    return (
        <button
            id={`agent-choice-${agent}`}
            type="button"
            role="radio"
            aria-checked={selected}
            data-selected={selected ? 'true' : undefined}
            tabIndex={tabIndex}
            onClick={() => onSelect(agent)}
            className={`relative flex min-w-0 items-center gap-2 rounded-md px-3 py-2.5 text-sm transition-colors focus-visible:ring-3 focus-visible:ring-ring/50 ${
                selected
                    ? 'bg-secondary font-medium ring-2 ring-ring'
                    : 'bg-surface-control hover:bg-muted'
            }`}>
            <AgentMark agent={agent} className="size-5 shrink-0" />
            <span className="min-w-0 truncate">{agentLabel(agent)}</span>
            {selected ? (
                <span
                    aria-hidden="true"
                    className="absolute -top-1.5 -right-1.5 flex size-5 items-center justify-center rounded-full bg-primary text-primary-foreground">
                    <CheckIcon className="size-3.5" />
                </span>
            ) : null}
        </button>
    )
}

/**
 * The setup prompt preview. Text wraps inside the dialog width and never
 * scrolls on its own: long tokens break, and the dialog body is the only
 * scroll region, so a normal desktop viewport needs no scroll at all.
 */
export function PromptPreview({ label, text }: { readonly label: string; readonly text: string }) {
    return (
        <div className="relative min-w-0">
            <pre
                tabIndex={0}
                aria-label={label}
                data-prompt-preview="true"
                className="max-w-full min-w-0 overflow-x-hidden overflow-y-visible whitespace-pre-wrap break-words [overflow-wrap:anywhere] rounded-md bg-surface-inset px-3 py-3 text-xs leading-5 text-foreground">
                {text}
            </pre>
        </div>
    )
}

/** What already counted as connected when the waiting step first opened. */
export interface ConnectionBaseline {
    readonly keyUsed: boolean
    readonly usedGrantIds: ReadonlySet<string>
}

/**
 * Finds a connection that is new since the baseline: the minted key first
 * used after the baseline, or a grant first used after it. A grant used last
 * month never counts.
 */
/** True when work captured an older connection generation than the current one. */
export function isStaleGeneration(captured: number, current: number): boolean {
    return captured !== current
}

export function findNewConnection(args: {
    readonly baseline: ConnectionBaseline
    readonly grants: readonly {
        readonly id: string
        readonly lastClient: string | null
        readonly lastUsedAt: number | null
    }[]
    readonly key: {
        readonly firstUsedAt: number | null
        readonly lastClient: string | null
    } | null
}): { readonly lastClient: string | null } | null {
    if (args.key !== null && args.key.firstUsedAt !== null && !args.baseline.keyUsed) {
        return args.key
    }
    const grant = args.grants.find(
        candidate => candidate.lastUsedAt !== null && !args.baseline.usedGrantIds.has(candidate.id)
    )
    return grant ?? null
}

interface AgentConnectDialogProps {
    readonly onConnected: () => void
    readonly onOpenChange: (open: boolean) => void
    readonly onPendingChange?: (pending: PendingAgentConnection | null) => void
    /** Bumped by the provider when the pending connection is abandoned elsewhere. */
    readonly cancelVersion?: number
    readonly open: boolean
}

/**
 * The waiting step's exits and feedback: Back and Start over always exist, so
 * reopening mid-connection never traps the person on this step. The guide
 * link appears once, here. After a check that found nothing, one status line
 * says so instead of leaving the click unanswered.
 */
export function WaitingStepFooter({
    checkedAt,
    checkedOnce,
    checking,
    onBack,
    onCheckNow,
    onStartOver,
}: {
    readonly checkedAt: number | null
    readonly checkedOnce: boolean
    readonly checking: boolean
    readonly onBack: () => void
    readonly onCheckNow: () => void
    readonly onStartOver: () => void
}) {
    const { locale } = useLanguage()
    return (
        <>
            {checkedOnce && !checking ? (
                <p role="status" className="text-sm text-muted-foreground">
                    {checkedAt === null
                        ? m.agent_connect_not_detected_yet()
                        : m.agent_connect_not_detected_at({
                              time: formatTime(checkedAt, getBrowserTimeZone(), locale),
                          })}
                </p>
            ) : null}
            <DialogFooter className="shrink-0 flex-col-reverse gap-2 bg-surface-raised pb-1 pt-3 sm:flex-row sm:justify-between">
                <div className="flex gap-2">
                    <Button type="button" variant="ghost" onClick={onBack}>
                        {m.agent_connect_back()}
                    </Button>
                    <Button type="button" variant="ghost" onClick={onStartOver}>
                        {m.publication_new_recovery_start_over()}
                    </Button>
                </div>
                <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row sm:items-center">
                    <a
                        className="self-start text-sm text-link hover:underline sm:self-auto"
                        href={guideUrl}
                        rel="noreferrer"
                        target="_blank">
                        {m.agent_connect_read_guide()}
                    </a>
                    <Button
                        type="button"
                        variant="secondary"
                        className="w-full sm:w-auto"
                        disabled={checking}
                        onClick={onCheckNow}>
                        {checking ? (
                            <RefreshIcon
                                aria-hidden="true"
                                className="animate-spin motion-reduce:animate-none"
                            />
                        ) : null}
                        {m.agent_connect_check_now()}
                    </Button>
                </div>
            </DialogFooter>
        </>
    )
}

interface MintedKey {
    readonly id: string
    /** Cleared to empty when the dialog closes; the id stays for detection. */
    readonly token: string
}

type Step = 1 | 2 | 3

/**
 * The three-step agent connection flow. It stays mounted after the first open
 * so an in-flight connection survives a close and reopen within the session.
 */
export function AgentConnectDialog({
    cancelVersion = 0,
    onConnected,
    onOpenChange,
    onPendingChange,
    open,
}: AgentConnectDialogProps) {
    useLanguage()
    const [step, setStep] = useState<Step>(1)
    const [agent, setAgent] = useState<AgentId | null>(null)
    const [allowPublishing, setAllowPublishing] = useState(false)
    const [minted, setMinted] = useState<MintedKey | null>(null)
    const [minting, setMinting] = useState(false)
    const [mintError, setMintError] = useState<string | null>(null)
    const [startOverConfirming, setStartOverConfirming] = useState(false)
    const [startingOver, setStartingOver] = useState(false)
    const [startOverError, setStartOverError] = useState<string | null>(null)
    const [togglePending, setTogglePending] = useState(false)
    const [showFullPrompt, setShowFullPrompt] = useState(false)
    const [connectMethod, setConnectMethod] = useState<'oauth' | 'api-key'>('oauth')
    const [connectedClient, setConnectedClient] = useState<string | null>(null)
    const [checking, setChecking] = useState(false)
    const [checkedOnce, setCheckedOnce] = useState(false)
    const [lastCheckedAt, setLastCheckedAt] = useState<number | null>(null)
    const [showFixes, setShowFixes] = useState(false)
    const mintingRef = useRef(false)
    const epochRef = useRef(0)
    const mintedRef = useRef<MintedKey | null>(null)
    const seenCancelRef = useRef(cancelVersion)
    const allowPublishingRef = useRef(false)
    const connectedRef = useRef(false)
    const baselineRef = useRef<ConnectionBaseline | null>(null)
    const baselinePromiseRef = useRef<Promise<ConnectionBaseline | null> | null>(null)
    const copiedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
    const stepHeadingRef = useRef<HTMLHeadingElement | null>(null)
    const firstStepRenderRef = useRef(true)
    // The step entrance travels towards the new step: forward steps arrive
    // from the right, a step back arrives from the left. It only plays when
    // the step actually changed, never on the opening mount, so it cannot
    // stack a sideways slide on top of the dialog entrance.
    const previousStepRef = useRef(step)
    const stepDirection = step >= previousStepRef.current ? 'forward' : 'back'
    const isStepTransition = step !== previousStepRef.current
    useEffect(() => {
        previousStepRef.current = step
    }, [step])
    const baseUrl = window.location.origin

    async function mint(selected: AgentId) {
        const epoch = epochRef.current
        setMinting(true)
        setMintError(null)
        try {
            // An unused quick-start key gets only seven days. Its first real
            // call extends it server-side to the normal key lifetime.
            const response = await api.createUserApiKey(
                quickStartKeyName(selected),
                null,
                Date.now() + 7 * 24 * 60 * 60 * 1000,
                draftCapabilities,
                { agent: selected }
            )
            if (isStaleGeneration(epoch, epochRef.current)) {
                // The connection was abandoned while this key was being made:
                // revoke the orphan instead of adopting it.
                void api.revokeUserApiKey(response.key.id).catch(() => undefined)
                return
            }
            const created = { id: response.key.id, token: response.token }
            mintedRef.current = created
            setMinted(created)
            // A publish choice made before the key existed applies now, so the
            // prompt text and the key scope never disagree.
            if (allowPublishingRef.current) {
                await api.updateUserApiKey(response.key.id, {
                    actionAccess: [...draftCapabilities, 'publication:dispatch'],
                })
            }
        } catch (caughtError) {
            setMintError(formatApiError(caughtError))
        } finally {
            if (!isStaleGeneration(epoch, epochRef.current)) {
                setMinting(false)
                mintingRef.current = false
            }
        }
    }

    async function ensureKeyMinted(selected: AgentId) {
        if (minted !== null || mintingRef.current) return
        mintingRef.current = true
        void mint(selected)
    }

    async function enterStep2(selected: AgentId) {
        setAgent(selected)
        setStep(2)
        setConnectMethod(agentSupportsOAuthSignIn(selected) ? 'oauth' : 'api-key')
        if (minted !== null) {
            // The same key now serves the newly picked agent; keep its name honest.
            try {
                await api.updateUserApiKey(minted.id, { name: quickStartKeyName(selected) })
            } catch {
                // A stale key name is cosmetic; the prompt text stays correct.
            }
            return
        }
        // Agents that sign in with OAuth need no key. Mint one only when the
        // person opens the API key path, so no unused key is left behind.
        if (agentSupportsOAuthSignIn(selected)) return
        if (!mintingRef.current) {
            mintingRef.current = true
            void mint(selected)
        }
    }

    async function handlePublishToggle(next: boolean) {
        setAllowPublishing(next)
        allowPublishingRef.current = next
        if (minted === null) return
        setTogglePending(true)
        setMintError(null)
        try {
            await api.updateUserApiKey(minted.id, {
                actionAccess: next
                    ? [...draftCapabilities, 'publication:dispatch']
                    : draftCapabilities,
            })
        } catch (caughtError) {
            setAllowPublishing(!next)
            allowPublishingRef.current = !next
            setMintError(formatApiError(caughtError))
        } finally {
            setTogglePending(false)
        }
    }

    /** Clears every in-flight connection field so a fresh setup starts clean. */
    function resetConnection() {
        epochRef.current += 1
        if (copiedTimerRef.current !== null) {
            clearTimeout(copiedTimerRef.current)
            copiedTimerRef.current = null
        }
        mintingRef.current = false
        mintedRef.current = null
        baselineRef.current = null
        baselinePromiseRef.current = null
        connectedRef.current = false
        allowPublishingRef.current = false
        setStep(1)
        setAgent(null)
        setAllowPublishing(false)
        setMinted(null)
        setMintError(null)
        setTogglePending(false)
        setShowFullPrompt(false)
        setConnectMethod('oauth')
        setConnectedClient(null)
        setChecking(false)
        setCheckedOnce(false)
        setLastCheckedAt(null)
        setShowFixes(false)
        setStartOverConfirming(false)
        setStartingOver(false)
        setStartOverError(null)
    }

    /**
     * Confirmed start-over from the prompt-unavailable state: the revoke is
     * awaited, and only its success resets the flow, so step 1 never shows
     * clean while the key is still live. A failure keeps this state and
     * shows its error beside the confirm row.
     */
    async function confirmStartOver() {
        if (startingOver) return
        setStartingOver(true)
        setStartOverError(null)
        try {
            const keyId = minted?.id ?? null
            if (keyId !== null) await api.revokeUserApiKey(keyId)
            resetConnection()
        } catch (caughtError) {
            setStartOverError(formatApiError(caughtError))
        } finally {
            setStartingOver(false)
        }
    }

    /** Abandons this connection: the minted quick-start key is revoked, then the flow resets. */
    function abandonConnection() {
        const keyId = mintedRef.current?.id ?? null
        if (keyId !== null) {
            void api.revokeUserApiKey(keyId).catch(() => undefined)
        }
        resetConnection()
    }

    useEffect(
        () => () => {
            if (copiedTimerRef.current !== null) clearTimeout(copiedTimerRef.current)
        },
        []
    )

    // Leaving step 2 cancels the pending auto-advance, so Back or Change
    // never jumps forward again moments later.
    useEffect(() => {
        if (step === 2) return
        if (copiedTimerRef.current !== null) {
            clearTimeout(copiedTimerRef.current)
            copiedTimerRef.current = null
        }
    }, [step])

    // Report the unfinished connection so the API keys page can show it and
    // offer abandoning it there while this dialog is closed.
    useEffect(() => {
        onPendingChange?.(
            agent !== null && step > 1 && connectedClient === null
                ? { agent: agentDisplayName(agent), keyId: minted?.id ?? null }
                : null
        )
    }, [agent, connectedClient, minted?.id, onPendingChange, step])

    // Abandoned from the API keys page: revoke the minted key and reset, so
    // the next open starts at step 1 instead of resuming the trap.
    useEffect(() => {
        if (cancelVersion === seenCancelRef.current) return
        seenCancelRef.current = cancelVersion
        abandonConnection()
        // abandonConnection reads only refs; it must run once per version bump.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [cancelVersion])

    // Closing the dialog drops the minted token for good, like the shown-once
    // key: the id and baseline stay so a reopened waiting step can still
    // detect the connection, but the prompt secret itself is gone.
    function blankMintedToken() {
        setShowFullPrompt(false)
        setMinted(current =>
            current === null || current.token === '' ? current : { id: current.id, token: '' }
        )
        if (mintedRef.current !== null && mintedRef.current.token !== '') {
            mintedRef.current = { id: mintedRef.current.id, token: '' }
        }
    }

    useEffect(() => {
        if (!open) blankMintedToken()
    }, [open])

    // Leaving or reloading the page (including a back-forward-cache
    // restore with the dialog frozen open) drops the token the same way.
    useEffect(() => {
        const onPageShow = (event: PageTransitionEvent) => {
            if (event.persisted) blankMintedToken()
        }
        window.addEventListener('pagehide', blankMintedToken)
        window.addEventListener('pageshow', onPageShow)
        return () => {
            window.removeEventListener('pagehide', blankMintedToken)
            window.removeEventListener('pageshow', onPageShow)
        }
    }, [])

    // Move focus to the new step heading so keyboard order matches the visual
    // order after each transition, including the automatic step after copying.
    useEffect(() => {
        if (firstStepRenderRef.current) {
            firstStepRenderRef.current = false
            return
        }
        stepHeadingRef.current?.focus()
    }, [step])

    function markConnected(clientName: string) {
        if (connectedRef.current) return
        connectedRef.current = true
        setConnectedClient(clientName)
        onConnected()
    }

    /**
     * Records which grants and whether the minted key already counted as
     * connected, the first time the waiting step checks. Only a connection
     * that is new since then can complete the flow, so an earlier grant for
     * another agent never counts here.
     */
    async function captureBaseline(): Promise<ConnectionBaseline | null> {
        if (baselineRef.current !== null) return baselineRef.current
        if (baselinePromiseRef.current === null) {
            const mintedAtCapture = minted
            baselinePromiseRef.current = (async () => {
                try {
                    const grantsResponse = await api.listOAuthGrants()
                    let keyUsed = false
                    if (mintedAtCapture !== null) {
                        const keysResponse = await api.listUserApiKeys()
                        keyUsed =
                            keysResponse.keys.find(candidate => candidate.id === mintedAtCapture.id)
                                ?.firstUsedAt != null
                    }
                    const baseline: ConnectionBaseline = {
                        keyUsed,
                        usedGrantIds: new Set(
                            grantsResponse.grants
                                .filter(candidate => candidate.lastUsedAt != null)
                                .map(candidate => candidate.id)
                        ),
                    }
                    baselineRef.current = baseline
                    return baseline
                } catch {
                    baselinePromiseRef.current = null
                    return null
                }
            })()
        }
        return baselinePromiseRef.current
    }

    async function checkConnected() {
        const epoch = epochRef.current
        setChecking(true)
        try {
            const baseline = await captureBaseline()
            if (baseline === null || isStaleGeneration(epoch, epochRef.current)) return
            const grantsResponse = await api.listOAuthGrants()
            let key: {
                readonly firstUsedAt: number | null
                readonly lastClient: string | null
            } | null = null
            if (minted !== null) {
                const keysResponse = await api.listUserApiKeys()
                const found = keysResponse.keys.find(candidate => candidate.id === minted.id)
                if (found !== undefined) {
                    key = { firstUsedAt: found.firstUsedAt, lastClient: found.lastClient }
                }
            }
            const connection = findNewConnection({
                baseline,
                grants: grantsResponse.grants,
                key,
            })
            if (isStaleGeneration(epoch, epochRef.current)) return
            if (connection !== null) {
                setCheckedOnce(false)
                markConnected(connection.lastClient ?? m.agent_connect_your_agent())
            } else {
                setCheckedOnce(true)
            }
        } catch {
            // The live signal may still arrive; the waiting view stays honest.
        } finally {
            setChecking(false)
        }
    }

    useEffect(() => {
        if (step !== 3) return
        setLastCheckedAt(null)
        const source = createUserRealtimeClient()
        const unsubscribe = source.subscribe(
            signal => {
                if (
                    signal.kind === 'api-key-used' &&
                    minted !== null &&
                    signal.use.keyId === minted.id
                ) {
                    if (baselineRef.current !== null && !baselineRef.current.keyUsed) {
                        markConnected(signal.use.clientName)
                    } else {
                        void checkConnected()
                    }
                }
            },
            // A proof call can land before this stream is subscribed on the
            // server. Rechecking on (re)connect closes that gap without polling.
            status => {
                if (status === 'connected') void checkConnected()
            }
        )
        void checkConnected()
        return () => {
            unsubscribe()
            source.close()
        }
        // checkConnected and markConnected read the minted key captured here.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [step, minted?.id])

    const promptInput =
        agent !== null && minted !== null && minted.token !== ''
            ? { agent, baseUrl, token: minted.token, allowPublishing }
            : null
    const promptUnavailable = minted !== null && minted.token === ''
    const visiblePrompt =
        promptInput === null
            ? ''
            : showFullPrompt
              ? buildAgentPrompt(promptInput)
              : maskedAgentPrompt(promptInput)
    const oauthFirst = agent !== null && agentSupportsOAuthSignIn(agent)
    const apiKeyPathOpen = !oauthFirst || connectMethod === 'api-key'
    const pasteText = agent !== null ? oauthPasteText(agent, baseUrl) : null

    function oauthStepOne(): string {
        switch (agent) {
            case 'claude-code':
                return m.agent_connect_oauth_step_claude_code()
            case 'codex':
                return m.agent_connect_oauth_step_codex()
            case 'chatgpt':
                return m.agent_connect_oauth_step_chatgpt()
            case 'claude':
                return m.agent_connect_oauth_step_claude()
            case 'cursor':
                return m.agent_connect_oauth_step_cursor_body()
            case 'vscode':
                return m.agent_connect_oauth_step_vscode_body()
            case 'gemini-cli':
                return m.agent_connect_oauth_step_gemini_cli_body()
            case 'mistral':
                return m.agent_connect_oauth_step_mistral_body()
            default:
                return m.agent_connect_oauth_step_other()
        }
    }

    function onAgentGridKeyDown(event: KeyboardEvent<HTMLDivElement>) {
        const keys = ['ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp', 'Home', 'End']
        if (!keys.includes(event.key)) return
        event.preventDefault()
        const currentIndex = agent === null ? -1 : agentIds.indexOf(agent)
        const last = agentIds.length - 1
        const nextKey = isRtlDocument() ? 'ArrowLeft' : 'ArrowRight'
        const nextIndex =
            event.key === 'Home'
                ? 0
                : event.key === 'End'
                  ? last
                  : event.key === nextKey || event.key === 'ArrowDown'
                    ? currentIndex === -1 || currentIndex === last
                        ? 0
                        : currentIndex + 1
                    : currentIndex <= 0
                      ? last
                      : currentIndex - 1
        const next = agentIds[nextIndex]!
        setAgent(next)
        requestAnimationFrame(() => {
            document.getElementById(`agent-choice-${next}`)?.focus()
        })
    }

    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent
                size="form"
                className="flex max-h-[calc(100dvh-2rem)] min-h-0 flex-col overflow-hidden">
                <DialogHeader className="shrink-0">
                    <DialogTitle>{m.agent_connect_title()}</DialogTitle>
                    <DialogDescription>{m.agent_connect_description()}</DialogDescription>
                </DialogHeader>
                <div className="shrink-0">
                    <StepIndicator step={step} connected={connectedClient !== null} />
                </div>
                <ScrollRegion
                    className={`min-h-0 flex-1${isStepTransition ? ` postdot-step-enter${stepDirection === 'back' ? ' postdot-step-enter-back' : ''}` : ''}`}
                    key={step}
                    rootClassName="flex min-h-0 flex-1 flex-col">
                    {step === 1 ? (
                        <div className="grid gap-4">
                            <h3
                                ref={stepHeadingRef}
                                tabIndex={-1}
                                className="text-sm font-medium outline-none">
                                {m.agent_connect_pick_agent()}
                            </h3>
                            <div
                                className="grid grid-cols-2 gap-2 sm:grid-cols-3"
                                role="radiogroup"
                                aria-label={m.agent_connect_pick_agent()}
                                onKeyDown={onAgentGridKeyDown}>
                                {agentIds.map((candidate, index) => (
                                    <AgentChoiceTile
                                        key={candidate}
                                        agent={candidate}
                                        selected={agent === candidate}
                                        tabIndex={
                                            agent === null
                                                ? index === 0
                                                    ? 0
                                                    : -1
                                                : agent === candidate
                                                  ? 0
                                                  : -1
                                        }
                                        onSelect={setAgent}
                                    />
                                ))}
                            </div>
                            {agent === null ? (
                                <p
                                    className="text-sm text-muted-foreground"
                                    id="agent-connect-choose-first"
                                    role="status">
                                    {m.agent_connect_choose_first()}
                                </p>
                            ) : null}
                        </div>
                    ) : null}

                    {step === 2 ? (
                        <div className="grid min-w-0 gap-4">
                            {agent !== null ? (
                                <div className="flex items-center justify-between gap-2">
                                    <h3
                                        ref={stepHeadingRef}
                                        tabIndex={-1}
                                        className="flex min-w-0 items-center gap-2 text-sm font-medium outline-none">
                                        <AgentMark agent={agent} className="size-6" />
                                        <span className="truncate">{agentLabel(agent)}</span>
                                    </h3>
                                    <Button
                                        type="button"
                                        size="sm"
                                        variant="ghost"
                                        onClick={() => setStep(1)}>
                                        {m.agent_connect_change()}
                                    </Button>
                                </div>
                            ) : null}
                            {mintError !== null ? (
                                <Alert variant="destructive">
                                    <AlertTitle>{m.access_action_failed()}</AlertTitle>
                                    <AlertDescription>{mintError}</AlertDescription>
                                </Alert>
                            ) : null}
                            {oauthFirst ? (
                                <Tabs
                                    value={connectMethod}
                                    onValueChange={value => {
                                        const next = value === 'api-key' ? 'api-key' : 'oauth'
                                        setConnectMethod(next)
                                        if (next === 'api-key' && agent !== null) {
                                            void ensureKeyMinted(agent)
                                        }
                                    }}>
                                    <TabsList
                                        aria-label={m.agent_connect_method_label()}
                                        className="w-full">
                                        <TabsTrigger value="oauth">
                                            {m.agent_connect_method_sign_in_tab()}
                                        </TabsTrigger>
                                        <TabsTrigger value="api-key">
                                            {m.agent_connect_method_api_key_tab()}
                                        </TabsTrigger>
                                    </TabsList>
                                </Tabs>
                            ) : null}
                            {oauthFirst && connectMethod === 'oauth' && agent !== null ? (
                                <div className="grid min-w-0 gap-2 rounded-md bg-surface-inset px-3 py-3">
                                    <div className="flex items-center gap-1">
                                        <p className="text-sm font-medium">
                                            {m.agent_connect_oauth_title()}
                                        </p>
                                        <ActionTooltip
                                            label={m.agent_connect_oauth_note()}
                                            shortcut={null}>
                                            <Button
                                                type="button"
                                                variant="ghost"
                                                size="icon-sm"
                                                aria-label={m.agent_connect_oauth_info_label()}>
                                                <InfoCircleIcon aria-hidden="true" />
                                            </Button>
                                        </ActionTooltip>
                                    </div>
                                    <CopyableSecretBox
                                        buttonProps={{ size: 'sm', variant: 'secondary' }}
                                        copiedLabel={
                                            pasteText !== null &&
                                            pasteText.instruction !== pasteText.address
                                                ? m.agent_connect_oauth_command_copied()
                                                : m.agent_connect_oauth_copied()
                                        }
                                        failedLabel={m.agent_connect_copy_unavailable()}
                                        label={
                                            pasteText !== null &&
                                            pasteText.instruction === pasteText.address
                                                ? m.agent_connect_oauth_copy_url()
                                                : m.agent_connect_oauth_copy_command()
                                        }
                                        text={pasteText?.instruction ?? ''}
                                    />
                                    <ol className="grid list-decimal gap-1 ps-5 text-sm text-muted-foreground">
                                        <li>{oauthStepOne()}</li>
                                        <li>{m.agent_connect_oauth_step_signin()}</li>
                                    </ol>
                                </div>
                            ) : null}
                            {apiKeyPathOpen ? (
                                <div className="grid min-w-0 gap-2">
                                    {promptInput !== null ? (
                                        <div className="flex items-center justify-between gap-2">
                                            <p className="text-sm font-medium">
                                                {m.agent_connect_prompt_label()}
                                            </p>
                                            <Button
                                                type="button"
                                                size="sm"
                                                variant="ghost"
                                                onClick={() =>
                                                    setShowFullPrompt(current => !current)
                                                }>
                                                {showFullPrompt ? (
                                                    <EyeClosedIcon aria-hidden="true" />
                                                ) : (
                                                    <EyeIcon aria-hidden="true" />
                                                )}
                                                {showFullPrompt
                                                    ? m.agent_connect_hide_full_prompt()
                                                    : m.agent_connect_show_full_prompt()}
                                            </Button>
                                        </div>
                                    ) : null}
                                    {minting || minted === null ? (
                                        <p
                                            className="flex items-center gap-2 rounded-md bg-surface-inset px-3 py-3 text-sm text-muted-foreground"
                                            role="status">
                                            <RefreshIcon
                                                aria-hidden="true"
                                                className="size-4 animate-spin motion-reduce:animate-none"
                                            />
                                            {m.agent_connect_creating_key()}
                                        </p>
                                    ) : promptUnavailable ? (
                                        <div className="grid gap-2">
                                            <p
                                                className="rounded-md bg-surface-inset px-3 py-3 text-sm text-muted-foreground"
                                                role="status">
                                                {m.agent_connect_prompt_unavailable_message()}
                                            </p>
                                            {startOverConfirming ? (
                                                <div className="grid gap-2">
                                                    <p className="text-sm text-muted-foreground">
                                                        {m.agent_connect_start_over_message()}
                                                    </p>
                                                    <div className="flex gap-2">
                                                        <Button
                                                            type="button"
                                                            size="sm"
                                                            variant="ghost"
                                                            disabled={startingOver}
                                                            onClick={() => void confirmStartOver()}>
                                                            {m.publication_new_recovery_start_over()}
                                                        </Button>
                                                        <Button
                                                            type="button"
                                                            size="sm"
                                                            variant="ghost"
                                                            disabled={startingOver}
                                                            onClick={() =>
                                                                setStartOverConfirming(false)
                                                            }>
                                                            {m.common_cancel()}
                                                        </Button>
                                                    </div>
                                                </div>
                                            ) : (
                                                <div>
                                                    <Button
                                                        type="button"
                                                        size="sm"
                                                        variant="ghost"
                                                        onClick={() => {
                                                            setStartOverError(null)
                                                            setStartOverConfirming(true)
                                                        }}>
                                                        {m.publication_new_recovery_start_over()}
                                                    </Button>
                                                </div>
                                            )}
                                            {startOverError !== null ? (
                                                <p
                                                    className="text-sm text-state-failed"
                                                    role="alert">
                                                    {startOverError}
                                                </p>
                                            ) : null}
                                        </div>
                                    ) : (
                                        <PromptPreview
                                            label={m.agent_connect_prompt_label()}
                                            text={visiblePrompt}
                                        />
                                    )}
                                    {promptInput !== null ? (
                                        <p className="text-sm text-muted-foreground">
                                            {showFullPrompt
                                                ? m.agent_connect_prompt_full_note()
                                                : m.agent_connect_prompt_masked_note()}
                                        </p>
                                    ) : null}
                                    {minted !== null ? (
                                        <div className="flex items-start gap-3">
                                            <Switch
                                                aria-label={m.agent_connect_allow_publishing()}
                                                checked={allowPublishing}
                                                disabled={togglePending}
                                                onCheckedChange={next =>
                                                    void handlePublishToggle(next)
                                                }
                                            />
                                            <div className="min-w-0">
                                                <p className="text-sm font-medium">
                                                    {m.agent_connect_allow_publishing()}
                                                </p>
                                                <p className="text-sm text-muted-foreground">
                                                    {m.agent_connect_allow_publishing_description()}
                                                </p>
                                            </div>
                                        </div>
                                    ) : null}
                                </div>
                            ) : null}
                        </div>
                    ) : null}

                    {step === 3 && connectedClient !== null ? (
                        <div className="grid gap-4">
                            <div className="flex items-start gap-3">
                                <CheckIcon
                                    aria-hidden="true"
                                    className="mt-0.5 size-6 shrink-0 text-state-published"
                                />
                                <div className="min-w-0">
                                    <p className="font-medium">
                                        {m.agent_connect_connected({ client: connectedClient })}
                                    </p>
                                    <p className="mt-1 text-sm text-muted-foreground">
                                        {m.agent_connect_connected_description()}
                                    </p>
                                </div>
                            </div>
                            <div className="grid gap-1 text-sm text-muted-foreground">
                                <p>{m.agent_connect_next_draft()}</p>
                                <p>
                                    {minted === null
                                        ? m.oauth_grants_description()
                                        : m.agent_connect_next_review()}
                                </p>
                            </div>
                        </div>
                    ) : null}

                    {step === 3 && connectedClient === null ? (
                        <div className="grid gap-4">
                            <h3
                                ref={stepHeadingRef}
                                tabIndex={-1}
                                className="flex items-center gap-2.5 text-sm font-medium outline-none"
                                role="status">
                                <span
                                    aria-hidden="true"
                                    className="relative flex size-2.5 shrink-0">
                                    <span className="absolute inline-flex size-full animate-ping rounded-full bg-foreground opacity-40 motion-reduce:animate-none" />
                                    <span className="relative inline-flex size-2.5 rounded-full bg-foreground" />
                                </span>
                                {agent !== null
                                    ? m.agent_connect_waiting_for({
                                          agent: agentDisplayName(agent),
                                      })
                                    : m.agent_connect_steps_connected()}
                            </h3>
                            <p className="text-sm text-muted-foreground">
                                {minted === null && oauthFirst
                                    ? m.agent_connect_oauth_step_signin()
                                    : m.agent_connect_waiting_description()}
                            </p>
                            {minted !== null ? (
                                <div className="grid gap-2">
                                    <button
                                        type="button"
                                        aria-expanded={showFixes}
                                        onClick={() => setShowFixes(current => !current)}
                                        className="flex w-fit items-center gap-1 rounded-md text-sm font-medium focus-visible:ring-3 focus-visible:ring-ring/50">
                                        {m.agent_connect_not_connecting()}
                                        <AltArrowDownIcon
                                            aria-hidden="true"
                                            className={`size-4 transition-transform motion-reduce:transition-none ${showFixes ? 'rotate-180' : ''}`}
                                        />
                                    </button>
                                    {showFixes ? (
                                        <div className="grid gap-2">
                                            <ul className="grid list-disc gap-1 ps-5 text-sm text-muted-foreground">
                                                <li>{m.agent_connect_fix_full_prompt()}</li>
                                                <li>{m.agent_connect_fix_store_key()}</li>
                                                <li>{m.agent_connect_fix_address()}</li>
                                            </ul>
                                        </div>
                                    ) : null}
                                </div>
                            ) : null}
                        </div>
                    ) : null}
                </ScrollRegion>
                {step === 1 ? (
                    <DialogFooter className="shrink-0 bg-surface-raised pb-1 pt-3">
                        <Button
                            type="button"
                            aria-describedby={
                                agent === null ? 'agent-connect-choose-first' : undefined
                            }
                            disabled={agent === null}
                            onClick={() => agent !== null && void enterStep2(agent)}>
                            {m.common_continue()}
                        </Button>
                    </DialogFooter>
                ) : null}
                {step === 2 ? (
                    <DialogFooter className="shrink-0 flex-col-reverse gap-2 bg-surface-raised pb-1 pt-3 sm:flex-row sm:justify-between">
                        <Button type="button" variant="ghost" onClick={() => setStep(1)}>
                            {m.agent_connect_back()}
                        </Button>
                        <div className="flex w-full flex-col-reverse gap-2 sm:w-auto sm:flex-row">
                            <Button
                                type="button"
                                variant="secondary"
                                className="w-full sm:w-auto"
                                disabled={apiKeyPathOpen && (minted === null || minting)}
                                onClick={() => setStep(3)}>
                                {m.common_continue()}
                            </Button>
                            {apiKeyPathOpen ? (
                                <CopyButton
                                    className="w-full sm:w-auto"
                                    copiedLabel={m.agent_connect_copied_button()}
                                    disabled={promptInput === null || minting}
                                    failedLabel={m.agent_connect_copy_unavailable()}
                                    label={m.agent_connect_copy_prompt()}
                                    onCopied={() => {
                                        toast.add({
                                            id: 'agent-connect-copied',
                                            title: m.agent_connect_copied(),
                                            type: 'success',
                                        })
                                        if (copiedTimerRef.current !== null) {
                                            clearTimeout(copiedTimerRef.current)
                                        }
                                        copiedTimerRef.current = setTimeout(() => {
                                            copiedTimerRef.current = null
                                            setStep(3)
                                        }, 900)
                                    }}
                                    onFailed={() => setShowFullPrompt(true)}
                                    text={promptInput === null ? '' : buildAgentPrompt(promptInput)}
                                />
                            ) : null}
                        </div>
                    </DialogFooter>
                ) : null}
                {step === 3 && connectedClient !== null ? (
                    <DialogFooter className="shrink-0 bg-surface-raised pb-1 pt-3">
                        <a
                            className="text-sm text-link hover:underline"
                            href={guideUrl}
                            rel="noreferrer"
                            target="_blank">
                            {m.agent_connect_read_guide()}
                        </a>
                        <Button type="button" onClick={() => onOpenChange(false)}>
                            {m.common_done()}
                        </Button>
                    </DialogFooter>
                ) : null}
                {step === 3 && connectedClient === null ? (
                    <WaitingStepFooter
                        checkedAt={checking ? null : lastCheckedAt}
                        checkedOnce={checkedOnce}
                        checking={checking}
                        onBack={() => setStep(2)}
                        onCheckNow={() => {
                            setLastCheckedAt(null)
                            void checkConnected().then(() => setLastCheckedAt(Date.now()))
                        }}
                        onStartOver={abandonConnection}
                    />
                ) : null}
            </DialogContent>
        </Dialog>
    )
}
