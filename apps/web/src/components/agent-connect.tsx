import { useSidebar } from '@postdot/ui/components/sidebar'
import { toast } from '@postdot/ui/components/toast'
import { Tooltip, TooltipContent, TooltipTrigger } from '@postdot/ui/components/tooltip'
import { BotIcon } from '@solar-icons/react/linear/bot'
import { CloseIcon } from '@solar-icons/react/linear/close'
import { useQuery } from '@tanstack/react-query'
import {
    createContext,
    lazy,
    Suspense,
    useCallback,
    useContext,
    useEffect,
    useState,
    type ReactNode,
} from 'react'

import { AgentMark } from '@/components/agent-marks'
import { api, formatApiError } from '@/lib/api'
import { useDashboardGlobal } from '@/lib/dashboard-context'
import { onboardingChecklistQueryKey, shouldShowAgentConnectPill } from '@/lib/first-run-checklist'
import { useLanguage } from '@/lib/i18n'
import * as m from '@/paraglide/messages.js'

const AgentConnectDialog = lazy(() =>
    import('./agent-connect-dialog').then(module => ({ default: module.AgentConnectDialog }))
)

/** A connection the wizard started but has not finished, reported by the dialog. */
export interface PendingAgentConnection {
    /** Display name of the chosen agent, such as "Claude Code". */
    readonly agent: string
    /** The minted quick-start key id, when the wizard created one. */
    readonly keyId: string | null
}

interface AgentConnectContextValue {
    readonly openAgentConnect: () => void
    readonly dismissPill: () => void
    /** Null while the server answer is still in flight. */
    readonly pillDismissed: boolean | null
    readonly dialogOpen: boolean
    /** The unfinished connection, shown on the API keys page so it can be abandoned there. */
    readonly pendingConnection: PendingAgentConnection | null
    readonly cancelPendingConnection: () => Promise<boolean>
    /** Why the last abandon attempt failed; the row stays so it can be retried. */
    readonly cancelError: string | null
}

const AgentConnectContext = createContext<AgentConnectContextValue | null>(null)

/**
 * Opens the agent connection dialog from the pill, the account menu and
 * Settings. Outside the provider (isolated renders) opening is a no-op and
 * the pill stays hidden.
 */
export function useAgentConnect(): AgentConnectContextValue {
    return (
        useContext(AgentConnectContext) ?? {
            openAgentConnect: () => {},
            dismissPill: () => {},
            pillDismissed: true,
            dialogOpen: false,
            pendingConnection: null,
            cancelPendingConnection: async () => false,
            cancelError: null,
        }
    )
}

/**
 * Hosts the lazy dialog and the dismissal state the sidebar pill reads. The
 * dismissal is remembered per user on the server, so hiding the pill on one
 * device hides it on every device. The dialog chunk loads only on first
 * open, which keeps the anonymous script budget untouched.
 */
export function AgentConnectProvider({ children }: { readonly children: ReactNode }) {
    useLanguage()
    const [dismissed, setDismissed] = useState<boolean | null>(null)
    const [open, setOpen] = useState(false)
    const [hasOpened, setHasOpened] = useState(false)
    const [pendingConnection, setPendingConnection] = useState<PendingAgentConnection | null>(null)
    const [cancelVersion, setCancelVersion] = useState(0)
    const [cancelError, setCancelError] = useState<string | null>(null)

    useEffect(() => {
        let cancelled = false
        void api
            .getAgentOnboarding()
            .then(state => {
                if (!cancelled) setDismissed(state.dismissed)
            })
            .catch(() => {
                // Without the answer the pill shows; the dialog reports its own errors.
                if (!cancelled) setDismissed(false)
            })
        return () => {
            cancelled = true
        }
    }, [])

    const openAgentConnect = useCallback(() => {
        setHasOpened(true)
        setOpen(true)
    }, [])

    const dismiss = useCallback(() => {
        setDismissed(true)
        void api.setAgentOnboardingDismissal(true).catch(error => {
            setDismissed(false)
            toast.add({
                id: 'agent-connect-dismiss-failed',
                title: m.agent_connect_dismiss_failed(),
                description: formatApiError(error),
                type: 'error',
            })
        })
    }, [])

    const handleConnected = useCallback(() => {
        setDismissed(true)
        void api.setAgentOnboardingDismissal(true).catch(() => {})
    }, [])

    // Abandoning revokes the minted key first. Only a confirmed revoke (or a
    // connection with no key) clears the row and resets the dialog; a failure
    // keeps the row and says why, so the attempt can be retried.
    const cancelPendingConnection = useCallback(async (): Promise<boolean> => {
        const keyId = pendingConnection?.keyId ?? null
        if (keyId !== null) {
            try {
                await api.revokeUserApiKey(keyId)
            } catch {
                setCancelError(m.agent_connect_cancel_failed())
                return false
            }
        }
        setCancelError(null)
        setPendingConnection(null)
        setCancelVersion(version => version + 1)
        return true
    }, [pendingConnection])

    const handlePendingChange = useCallback((pending: PendingAgentConnection | null) => {
        setPendingConnection(pending)
        if (pending === null) setCancelError(null)
    }, [])

    return (
        <AgentConnectContext.Provider
            value={{
                openAgentConnect,
                dismissPill: dismiss,
                pillDismissed: dismissed,
                dialogOpen: open,
                pendingConnection,
                cancelPendingConnection,
                cancelError,
            }}>
            {children}
            {hasOpened ? (
                <Suspense fallback={null}>
                    <AgentConnectDialog
                        cancelVersion={cancelVersion}
                        open={open}
                        onOpenChange={setOpen}
                        onConnected={handleConnected}
                        onPendingChange={handlePendingChange}
                    />
                </Suspense>
            ) : null}
        </AgentConnectContext.Provider>
    )
}

const pillAgents = ['claude-code', 'codex', 'grok', 'n8n'] as const

/**
 * The entry pill in the sidebar footer. It lives in the layout flow rather
 * than floating over content, so it never covers a navigation target. One
 * calm line: overlapping agent marks, then the label. The dismiss control
 * rests invisible over the pill's end and appears on hover or keyboard
 * focus; it stays in the tab order either way. When the sidebar is too
 * narrow for the full label, a short one stands in instead of wrapping.
 * In the icon-collapsed sidebar a single icon button with a tooltip
 * stands in, so the entry point never disappears. While the first-run
 * checklist is visible its own Connect agent row carries the same action,
 * so the pill stands down until the checklist is dismissed or complete;
 * the checklist query is the shared one, so dismissing it brings the pill
 * back without a reload.
 */
export function AgentConnectPill() {
    const { locale } = useLanguage()
    const { dismissPill, dialogOpen, openAgentConnect, pillDismissed } = useAgentConnect()
    const { setOpenMobile } = useSidebar()
    const { selectedWorkspaceId } = useDashboardGlobal()
    const checklistQuery = useQuery({
        queryKey: onboardingChecklistQueryKey(selectedWorkspaceId),
        queryFn: () => api.getOnboardingChecklist(selectedWorkspaceId),
        staleTime: 0,
    })
    if (
        dialogOpen ||
        !shouldShowAgentConnectPill({
            pillDismissed,
            checklist: checklistQuery.data,
            checklistUnavailable: checklistQuery.isError,
        })
    )
        return null
    const openFromPill = () => {
        // On mobile the pill sits in the drawer; close it so two modal
        // layers never stack.
        setOpenMobile(false)
        openAgentConnect()
    }
    // Long titles never fit the 15rem sidebar, so they use the short label
    // until the mobile drawer (18rem) gives the full one room.
    const longTitle = locale === 'de' || locale === 'fr'
    // The full label fits the mobile drawer (18rem) but not the 15rem
    // sidebar beside the marks and the dismiss slot, so the short label
    // stands in there rather than truncating.
    const fullLabelClass = longTitle ? 'hidden @min-[17rem]:inline' : 'hidden @min-[15.5rem]:inline'
    const shortLabelClass = longTitle
        ? 'inline @min-[17rem]:hidden'
        : 'inline @min-[15.5rem]:hidden'
    return (
        <>
            <div
                data-agent-connect-pill="true"
                className="@container group relative flex w-full items-center rounded-full bg-secondary transition-transform duration-150 hover:-translate-y-0.5 motion-reduce:transform-none motion-reduce:transition-none group-data-[collapsible=icon]:hidden">
                <button
                    type="button"
                    onClick={openFromPill}
                    className="flex min-h-9 w-full min-w-0 items-center gap-2 rounded-full py-1 pr-3 pl-3 text-sm font-medium focus-visible:ring-3 focus-visible:ring-ring/50">
                    <span aria-hidden="true" className="flex shrink-0 items-center">
                        {pillAgents.map((agent, index) => (
                            <AgentMark
                                key={agent}
                                agent={agent}
                                className={`size-[18px] rounded-full ring-1 ring-secondary ${
                                    index > 0 ? '-ms-1.5' : ''
                                }`}
                            />
                        ))}
                    </span>
                    <span className={`min-w-0 truncate text-left leading-none ${fullLabelClass}`}>
                        {m.agent_connect_title()}
                    </span>
                    <span className={`min-w-0 truncate text-left leading-none ${shortLabelClass}`}>
                        {m.agent_connect_title_short()}
                    </span>
                </button>
                <button
                    type="button"
                    aria-label={m.agent_connect_dismiss()}
                    onClick={dismissPill}
                    className="absolute top-1/2 right-1 flex size-7 -translate-y-1/2 items-center justify-center rounded-full text-muted-foreground opacity-0 transition-opacity hover:bg-muted hover:text-foreground focus-visible:opacity-100 focus-visible:ring-3 focus-visible:ring-ring/50 group-hover:opacity-100">
                    <CloseIcon aria-hidden="true" className="size-3.5" />
                </button>
            </div>
            <Tooltip>
                <TooltipTrigger
                    render={
                        <button
                            type="button"
                            aria-label={m.agent_connect_title()}
                            onClick={openFromPill}
                            className="mx-auto hidden size-9 items-center justify-center rounded-full bg-secondary text-foreground transition-transform duration-150 hover:-translate-y-0.5 focus-visible:ring-3 focus-visible:ring-ring/50 group-data-[collapsible=icon]:flex motion-reduce:transform-none motion-reduce:transition-none">
                            <BotIcon aria-hidden="true" className="size-5" />
                        </button>
                    }
                />
                <TooltipContent side="right">{m.agent_connect_title()}</TooltipContent>
            </Tooltip>
        </>
    )
}
