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
import { toast } from '@postdot/ui/components/toast'
import { AltArrowDownIcon } from '@solar-icons/react/linear/alt-arrow-down'
import { CheckIcon } from '@solar-icons/react/linear/check'
import { CheckCircleIcon } from '@solar-icons/react/linear/check-circle'
import { CopyIcon } from '@solar-icons/react/linear/copy'
import { EyeIcon } from '@solar-icons/react/linear/eye'
import { EyeClosedIcon } from '@solar-icons/react/linear/eye-closed'
import { RefreshIcon } from '@solar-icons/react/linear/refresh'
import { useEffect, useRef, useState } from 'react'

import { AgentMark } from '@/components/agent-marks'
import {
    agentDisplayName,
    agentIds,
    buildAgentPrompt,
    maskedAgentPrompt,
    quickStartKeyName,
    type AgentId,
} from '@/lib/agent-connect-prompts'
import { api, formatApiError, type UserApiKeyCapability } from '@/lib/api'
import { useLanguage } from '@/lib/i18n'
import { createUserRealtimeClient } from '@/lib/project-realtime'
import * as m from '@/paraglide/messages.js'

const guideUrl = 'https://postdot.app/docs/connect-your-agent'
const draftCapabilities: UserApiKeyCapability[] = ['project:read', 'publication:manage']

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
                            {done ? <CheckIcon className="size-3.5" /> : number}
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

interface AgentConnectDialogProps {
    readonly onConnected: () => void
    readonly onOpenChange: (open: boolean) => void
    readonly open: boolean
}

interface MintedKey {
    readonly id: string
    readonly token: string
}

type Step = 1 | 2 | 3

/**
 * The three-step agent connection flow. It stays mounted after the first open
 * so an in-flight connection survives a close and reopen within the session.
 */
export function AgentConnectDialog({ onConnected, onOpenChange, open }: AgentConnectDialogProps) {
    useLanguage()
    const [step, setStep] = useState<Step>(1)
    const [agent, setAgent] = useState<AgentId | null>(null)
    const [allowPublishing, setAllowPublishing] = useState(false)
    const [minted, setMinted] = useState<MintedKey | null>(null)
    const [minting, setMinting] = useState(false)
    const [mintError, setMintError] = useState<string | null>(null)
    const [togglePending, setTogglePending] = useState(false)
    const [showFullPrompt, setShowFullPrompt] = useState(false)
    const [copyError, setCopyError] = useState<string | null>(null)
    const [connectedClient, setConnectedClient] = useState<string | null>(null)
    const [checking, setChecking] = useState(false)
    const [copied, setCopied] = useState(false)
    const [showFixes, setShowFixes] = useState(false)
    const mintingRef = useRef(false)
    const allowPublishingRef = useRef(false)
    const connectedRef = useRef(false)
    const copiedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
    const stepHeadingRef = useRef<HTMLHeadingElement | null>(null)
    const firstStepRenderRef = useRef(true)
    const baseUrl = window.location.origin

    async function mint(selected: AgentId) {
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
            setMinted({ id: response.key.id, token: response.token })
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
            setMinting(false)
            mintingRef.current = false
        }
    }

    async function enterStep2(selected: AgentId) {
        setAgent(selected)
        setStep(2)
        if (minted !== null) {
            // The same key now serves the newly picked agent; keep its name honest.
            try {
                await api.updateUserApiKey(minted.id, { name: quickStartKeyName(selected) })
            } catch {
                // A stale key name is cosmetic; the prompt text stays correct.
            }
            return
        }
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

    async function handleCopyMcpUrl() {
        try {
            await navigator.clipboard.writeText(`${baseUrl}/mcp`)
            toast.add({
                id: 'agent-connect-oauth-copied',
                title: m.agent_connect_oauth_copied(),
                type: 'success',
            })
        } catch {
            setCopyError(m.agent_connect_copy_unavailable())
        }
    }

    async function handleCopy() {
        if (agent === null || minted === null) return
        setCopyError(null)
        try {
            await navigator.clipboard.writeText(
                buildAgentPrompt({ agent, baseUrl, token: minted.token, allowPublishing })
            )
            toast.add({
                id: 'agent-connect-copied',
                title: m.agent_connect_copied(),
                type: 'success',
            })
            setCopied(true)
            copiedTimerRef.current = setTimeout(() => {
                setCopied(false)
                setStep(3)
            }, 900)
        } catch {
            setCopyError(m.agent_connect_copy_unavailable())
        }
    }

    useEffect(
        () => () => {
            if (copiedTimerRef.current !== null) clearTimeout(copiedTimerRef.current)
        },
        []
    )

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

    async function checkConnected() {
        if (minted === null) return
        setChecking(true)
        try {
            const response = await api.listUserApiKeys()
            const key = response.keys.find(candidate => candidate.id === minted.id)
            if (key?.firstUsedAt != null) {
                markConnected(key.lastClient ?? m.agent_connect_your_agent())
            }
        } catch {
            // The live signal may still arrive; the waiting view stays honest.
        } finally {
            setChecking(false)
        }
    }

    useEffect(() => {
        if (step !== 3 || minted === null) return
        const source = createUserRealtimeClient()
        const unsubscribe = source.subscribe(
            signal => {
                if (signal.kind === 'api-key-used' && signal.use.keyId === minted.id) {
                    markConnected(signal.use.clientName)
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
        agent !== null && minted !== null
            ? { agent, baseUrl, token: minted.token, allowPublishing }
            : null
    const visiblePrompt =
        promptInput === null
            ? ''
            : showFullPrompt
              ? buildAgentPrompt(promptInput)
              : maskedAgentPrompt(promptInput)

    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto bg-surface-raised sm:max-w-xl">
                <DialogHeader>
                    <DialogTitle>{m.agent_connect_title()}</DialogTitle>
                    <DialogDescription>{m.agent_connect_description()}</DialogDescription>
                </DialogHeader>
                <StepIndicator step={step} connected={connectedClient !== null} />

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
                            aria-label={m.agent_connect_pick_agent()}>
                            {agentIds.map(candidate => {
                                const selected = agent === candidate
                                return (
                                    <button
                                        key={candidate}
                                        type="button"
                                        role="radio"
                                        aria-checked={selected}
                                        onClick={() => setAgent(candidate)}
                                        className={`flex items-center gap-2 rounded-md px-3 py-2.5 text-sm transition-colors focus-visible:ring-3 focus-visible:ring-ring/50 ${
                                            selected
                                                ? 'bg-secondary font-medium'
                                                : 'bg-surface-control hover:bg-muted'
                                        }`}>
                                        <AgentMark agent={candidate} className="size-5" />
                                        <span className="min-w-0 truncate">
                                            {agentDisplayName(candidate)}
                                        </span>
                                    </button>
                                )
                            })}
                        </div>
                        <DialogFooter>
                            <Button
                                type="button"
                                disabled={agent === null}
                                onClick={() => agent !== null && void enterStep2(agent)}>
                                {m.common_continue()}
                            </Button>
                        </DialogFooter>
                    </div>
                ) : null}

                {step === 2 ? (
                    <div className="grid gap-4">
                        {agent !== null ? (
                            <div className="flex items-center justify-between gap-2">
                                <h3
                                    ref={stepHeadingRef}
                                    tabIndex={-1}
                                    className="flex min-w-0 items-center gap-2 text-sm font-medium outline-none">
                                    <AgentMark agent={agent} className="size-6" />
                                    <span className="truncate">{agentDisplayName(agent)}</span>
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
                        <div className="grid gap-2 rounded-md bg-surface-inset px-3 py-3">
                            <p className="text-sm font-medium">{m.agent_connect_oauth_title()}</p>
                            <p className="text-sm text-muted-foreground">
                                {m.agent_connect_oauth_description()}
                            </p>
                            <div className="flex items-center gap-2">
                                <code className="min-w-0 flex-1 truncate rounded-md bg-surface-field px-3 py-2 text-xs">
                                    {`${baseUrl}/mcp`}
                                </code>
                                <Button
                                    type="button"
                                    size="sm"
                                    variant="secondary"
                                    onClick={() => void handleCopyMcpUrl()}>
                                    <CopyIcon aria-hidden="true" />
                                    {m.agent_connect_oauth_copy_url()}
                                </Button>
                            </div>
                            <p className="text-xs text-muted-foreground">
                                {m.agent_connect_oauth_note()}
                            </p>
                        </div>
                        <p className="text-sm font-medium">{m.agent_connect_key_fallback()}</p>
                        <div className="grid gap-2">
                            <div className="flex items-center justify-between gap-2">
                                <p className="text-sm font-medium">
                                    {m.agent_connect_prompt_label()}
                                </p>
                                <Button
                                    type="button"
                                    size="sm"
                                    variant="ghost"
                                    disabled={minted === null}
                                    onClick={() => setShowFullPrompt(current => !current)}>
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
                            ) : (
                                <div className="relative">
                                    <pre
                                        tabIndex={0}
                                        aria-label={m.agent_connect_prompt_label()}
                                        className={`overflow-y-auto whitespace-pre-wrap rounded-md bg-surface-inset px-3 py-3 text-xs leading-5 text-foreground ${
                                            showFullPrompt ? 'max-h-64' : 'max-h-32'
                                        }`}>
                                        {visiblePrompt}
                                    </pre>
                                    {showFullPrompt ? null : (
                                        <div
                                            aria-hidden="true"
                                            className="pointer-events-none absolute inset-x-0 bottom-0 h-10 rounded-b-md bg-gradient-to-t from-surface-inset to-transparent"
                                        />
                                    )}
                                </div>
                            )}
                            <p className="text-sm text-muted-foreground">
                                {showFullPrompt
                                    ? m.agent_connect_prompt_full_note()
                                    : m.agent_connect_prompt_masked_note()}
                            </p>
                            {copyError !== null ? (
                                <p className="text-sm text-state-failed" role="alert">
                                    {copyError}
                                </p>
                            ) : null}
                        </div>
                        <div className="flex items-start gap-3">
                            <Switch
                                aria-label={m.agent_connect_allow_publishing()}
                                checked={allowPublishing}
                                disabled={minted === null || togglePending}
                                onCheckedChange={next => void handlePublishToggle(next)}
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
                        <DialogFooter className="flex-col-reverse gap-2 sm:flex-row sm:justify-between">
                            <Button type="button" variant="ghost" onClick={() => setStep(1)}>
                                {m.agent_connect_back()}
                            </Button>
                            <div className="flex w-full flex-col-reverse gap-2 sm:w-auto sm:flex-row">
                                <Button
                                    type="button"
                                    variant="secondary"
                                    className="w-full sm:w-auto"
                                    disabled={minted === null || minting || copied}
                                    onClick={() => setStep(3)}>
                                    {m.common_continue()}
                                </Button>
                                <Button
                                    type="button"
                                    className="w-full sm:w-auto"
                                    disabled={minted === null || minting || copied}
                                    aria-live="polite"
                                    onClick={() => void handleCopy()}>
                                    {copied ? (
                                        <CheckIcon aria-hidden="true" />
                                    ) : (
                                        <CopyIcon aria-hidden="true" />
                                    )}
                                    {copied
                                        ? m.agent_connect_copied_button()
                                        : m.agent_connect_copy_prompt()}
                                </Button>
                            </div>
                        </DialogFooter>
                    </div>
                ) : null}

                {step === 3 ? (
                    connectedClient !== null ? (
                        <div className="grid gap-4">
                            <div className="flex items-start gap-3">
                                <CheckCircleIcon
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
                                <p>{m.agent_connect_next_review()}</p>
                            </div>
                            <DialogFooter>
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
                        </div>
                    ) : (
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
                                {m.agent_connect_waiting_description()}
                            </p>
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
                                        <ul className="grid list-disc gap-1 pl-5 text-sm text-muted-foreground">
                                            <li>{m.agent_connect_fix_full_prompt()}</li>
                                            <li>{m.agent_connect_fix_store_key()}</li>
                                            <li>{m.agent_connect_fix_address()}</li>
                                        </ul>
                                        <a
                                            className="w-fit text-sm text-link hover:underline"
                                            href={guideUrl}
                                            rel="noreferrer"
                                            target="_blank">
                                            {m.agent_connect_read_guide()}
                                        </a>
                                    </div>
                                ) : null}
                            </div>
                            <DialogFooter className="flex-col-reverse gap-2 sm:flex-row sm:justify-between">
                                <a
                                    className="text-sm text-link hover:underline"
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
                                    onClick={() => void checkConnected()}>
                                    {checking ? (
                                        <RefreshIcon
                                            aria-hidden="true"
                                            className="animate-spin motion-reduce:animate-none"
                                        />
                                    ) : null}
                                    {m.agent_connect_check_now()}
                                </Button>
                            </DialogFooter>
                        </div>
                    )
                ) : null}
            </DialogContent>
        </Dialog>
    )
}
