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
import { BotIcon } from '@solar-icons/react/linear/bot'
import { ChatRoundIcon } from '@solar-icons/react/linear/chat-round'
import { CheckCircleIcon } from '@solar-icons/react/linear/check-circle'
import { CodeIcon } from '@solar-icons/react/linear/code'
import { CopyIcon } from '@solar-icons/react/linear/copy'
import { EyeIcon } from '@solar-icons/react/linear/eye'
import { EyeClosedIcon } from '@solar-icons/react/linear/eye-closed'
import { LinkIcon } from '@solar-icons/react/linear/link'
import { RefreshIcon } from '@solar-icons/react/linear/refresh'
import { Widget2Icon } from '@solar-icons/react/linear/widget-2'
import { useEffect, useRef, useState, type ComponentType } from 'react'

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

const agentIcons: Record<
    AgentId,
    ComponentType<{ className?: string; 'aria-hidden'?: boolean | 'true' | 'false' }>
> = {
    'claude-code': CodeIcon,
    codex: CodeIcon,
    chatgpt: ChatRoundIcon,
    claude: ChatRoundIcon,
    grok: BotIcon,
    n8n: LinkIcon,
    other: Widget2Icon,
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
    const mintingRef = useRef(false)
    const connectedRef = useRef(false)
    const baseUrl = window.location.origin

    async function mint(selected: AgentId) {
        setMinting(true)
        setMintError(null)
        try {
            const response = await api.createUserApiKey(
                quickStartKeyName(selected),
                null,
                undefined,
                draftCapabilities,
                { agent: selected }
            )
            setMinted({ id: response.key.id, token: response.token })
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
            setMintError(formatApiError(caughtError))
        } finally {
            setTogglePending(false)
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
        } catch {
            setCopyError(m.agent_connect_copy_unavailable())
        }
    }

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

                {step === 1 ? (
                    <div className="grid gap-4">
                        <p className="text-sm font-medium">{m.agent_connect_pick_agent()}</p>
                        <div
                            className="grid grid-cols-2 gap-2 sm:grid-cols-3"
                            role="radiogroup"
                            aria-label={m.agent_connect_pick_agent()}>
                            {agentIds.map(candidate => {
                                const Icon = agentIcons[candidate]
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
                                        <Icon aria-hidden="true" className="size-4 shrink-0" />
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
                        <p className="text-sm text-muted-foreground">
                            {m.agent_connect_step2_for({
                                agent: agent === null ? '' : agentDisplayName(agent),
                            })}
                        </p>
                        {mintError !== null ? (
                            <Alert variant="destructive">
                                <AlertTitle>{m.access_action_failed()}</AlertTitle>
                                <AlertDescription>{mintError}</AlertDescription>
                            </Alert>
                        ) : null}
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
                                    className="flex items-center gap-2 rounded-md bg-surface-field px-3 py-3 text-sm text-muted-foreground shadow-field"
                                    role="status">
                                    <RefreshIcon
                                        aria-hidden="true"
                                        className="size-4 animate-spin motion-reduce:animate-none"
                                    />
                                    {m.agent_connect_creating_key()}
                                </p>
                            ) : (
                                <pre
                                    tabIndex={0}
                                    className="max-h-64 overflow-y-auto whitespace-pre-wrap rounded-md bg-surface-field px-3 py-3 text-xs leading-5 text-foreground shadow-field">
                                    {visiblePrompt}
                                </pre>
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
                        <DialogFooter className="sm:justify-between">
                            <Button type="button" variant="ghost" onClick={() => setStep(1)}>
                                {m.agent_connect_back()}
                            </Button>
                            <div className="flex gap-2">
                                <Button
                                    type="button"
                                    disabled={minted === null || minting}
                                    onClick={() => void handleCopy()}>
                                    <CopyIcon aria-hidden="true" />
                                    {m.agent_connect_copy_prompt()}
                                </Button>
                                <Button
                                    type="button"
                                    disabled={minted === null || minting}
                                    onClick={() => setStep(3)}>
                                    {m.common_continue()}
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
                            <p className="flex items-center gap-2 text-sm" role="status">
                                <RefreshIcon
                                    aria-hidden="true"
                                    className="size-4 animate-spin motion-reduce:animate-none"
                                />
                                {m.agent_connect_waiting()}
                            </p>
                            <p className="text-sm text-muted-foreground">
                                {m.agent_connect_waiting_description()}
                            </p>
                            <DialogFooter className="sm:justify-between">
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
                                    disabled={checking}
                                    onClick={() => void checkConnected()}>
                                    {checking ? (
                                        <RefreshIcon
                                            aria-hidden="true"
                                            className="animate-spin motion-reduce:animate-none"
                                        />
                                    ) : null}
                                    {m.agent_connect_check_again()}
                                </Button>
                            </DialogFooter>
                        </div>
                    )
                ) : null}
            </DialogContent>
        </Dialog>
    )
}
