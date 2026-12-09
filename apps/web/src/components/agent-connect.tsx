import { toast } from '@postdot/ui/components/toast'
import { BotIcon } from '@solar-icons/react/linear/bot'
import { ChatRoundIcon } from '@solar-icons/react/linear/chat-round'
import { CloseIcon } from '@solar-icons/react/linear/close'
import { CodeIcon } from '@solar-icons/react/linear/code'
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
}

const AgentConnectContext = createContext<AgentConnectContextValue | null>(null)

/**
 * Opens the agent connection dialog from the pill, the account menu and
 * Settings. Outside the provider (isolated renders) opening is a no-op.
 */
export function useAgentConnect(): AgentConnectContextValue {
    return useContext(AgentConnectContext) ?? { openAgentConnect: () => {} }
}

/**
 * Hosts the "Connect your agent" pill and its lazy dialog. The dismissal is
 * remembered per user on the server, so hiding the pill on one device hides
 * it on every device. The dialog chunk loads only on first open, which keeps
 * the anonymous script budget untouched.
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
        <AgentConnectContext.Provider value={{ openAgentConnect }}>
            {children}
            {dismissed === false && !open ? (
                <div
                    data-agent-connect-pill="true"
                    className="fixed bottom-[max(1rem,env(safe-area-inset-bottom))] left-[max(1rem,env(safe-area-inset-left))] z-30 flex items-center gap-1 rounded-full bg-surface-raised py-1 pr-1 pl-3 shadow-overlay">
                    <button
                        type="button"
                        onClick={openAgentConnect}
                        className="flex min-h-9 items-center gap-2 rounded-full pr-1 text-sm font-medium transition-transform duration-150 hover:-translate-y-0.5 focus-visible:ring-3 focus-visible:ring-ring/50 motion-reduce:transform-none motion-reduce:transition-none">
                        <BotIcon aria-hidden="true" className="size-4 shrink-0" />
                        {m.agent_connect_title()}
                        <span
                            aria-hidden="true"
                            className="flex items-center gap-0.5 text-muted-foreground">
                            <ChatRoundIcon className="size-3.5" />
                            <CodeIcon className="size-3.5" />
                        </span>
                    </button>
                    <button
                        type="button"
                        aria-label={m.agent_connect_dismiss()}
                        onClick={dismiss}
                        className="flex size-8 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50">
                        <CloseIcon aria-hidden="true" className="size-4" />
                    </button>
                </div>
            ) : null}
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
