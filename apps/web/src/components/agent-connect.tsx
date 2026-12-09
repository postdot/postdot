import { useSidebar } from '@postdot/ui/components/sidebar'
import { toast } from '@postdot/ui/components/toast'
import { BotIcon } from '@solar-icons/react/linear/bot'
import { ChatRoundIcon } from '@solar-icons/react/linear/chat-round'
import { CloseIcon } from '@solar-icons/react/linear/close'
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

import { api, formatApiError } from '@/lib/api'
import { useLanguage } from '@/lib/i18n'
import * as m from '@/paraglide/messages.js'

const AgentConnectDialog = lazy(() =>
    import('./agent-connect-dialog').then(module => ({ default: module.AgentConnectDialog }))
)

interface AgentConnectContextValue {
    readonly openAgentConnect: () => void
    readonly dismissPill: () => void
    /** Null while the server answer is still in flight. */
    readonly pillDismissed: boolean | null
    readonly dialogOpen: boolean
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

    return (
        <AgentConnectContext.Provider
            value={{
                openAgentConnect,
                dismissPill: dismiss,
                pillDismissed: dismissed,
                dialogOpen: open,
            }}>
            {children}
            {hasOpened ? (
                <Suspense fallback={null}>
                    <AgentConnectDialog
                        open={open}
                        onOpenChange={setOpen}
                        onConnected={handleConnected}
                    />
                </Suspense>
            ) : null}
        </AgentConnectContext.Provider>
    )
}

/**
 * The entry pill in the sidebar footer. It lives in the layout flow rather
 * than floating over content, so it never covers a navigation target. In the
 * icon-collapsed sidebar it hides; the account menu and Settings stay open.
 */
export function AgentConnectPill() {
    useLanguage()
    const { dismissPill, dialogOpen, openAgentConnect, pillDismissed } = useAgentConnect()
    const { setOpenMobile } = useSidebar()
    if (pillDismissed !== false || dialogOpen) return null
    const openFromPill = () => {
        // On mobile the pill sits in the drawer; close it so two modal
        // layers never stack.
        setOpenMobile(false)
        openAgentConnect()
    }
    return (
        <div
            data-agent-connect-pill="true"
            className="flex w-full items-center gap-1 rounded-full bg-secondary py-1 pr-1 pl-2.5 group-data-[collapsible=icon]:hidden">
            <button
                type="button"
                onClick={openFromPill}
                className="flex min-h-9 min-w-0 flex-1 items-center gap-1.5 rounded-full pr-1 text-sm font-medium transition-transform duration-150 hover:-translate-y-0.5 focus-visible:ring-3 focus-visible:ring-ring/50 motion-reduce:transform-none motion-reduce:transition-none">
                <BotIcon aria-hidden="true" className="size-4 shrink-0" />
                <span className="min-w-0 flex-1 text-left leading-tight">
                    {m.agent_connect_title()}
                </span>
                <span
                    aria-hidden="true"
                    className="flex shrink-0 items-center text-muted-foreground">
                    <ChatRoundIcon className="size-3.5" />
                </span>
            </button>
            <button
                type="button"
                aria-label={m.agent_connect_dismiss()}
                onClick={dismissPill}
                className="flex size-8 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50">
                <CloseIcon aria-hidden="true" className="size-4" />
            </button>
        </div>
    )
}
