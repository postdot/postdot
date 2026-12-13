import { Button } from '@postdot/ui/components/button'
import { InfoCircleIcon } from '@solar-icons/react/linear/info-circle'
import { RefreshIcon } from '@solar-icons/react/linear/refresh'
import { Component, type ReactNode } from 'react'

import * as m from '@/paraglide/messages.js'

// Messages a browser produces when a lazy chunk cannot be fetched, typically after a
// deployment replaced the asset this tab still points at. Re-rendering the lazy
// component cannot recover from those: only a fresh document load resolves the URL.
const chunkFailureSignatures = [
    'error loading dynamically imported module',
    'failed to fetch dynamically imported module',
    'failed to import',
    'failed to load module script',
    'importing a module script failed',
    'loading chunk',
]

function isChunkLoadFailure(failure: Error): boolean {
    const message = `${failure.name} ${failure.message}`.toLowerCase()
    return chunkFailureSignatures.some(signature => message.includes(signature))
}

interface PaneErrorBoundaryProps {
    readonly children: ReactNode
    /** Chrome renders a quiet bar so the shell keeps its layout when a chunk fails. */
    readonly chrome?: boolean
    readonly onClose?: (() => void) | undefined
    /** Any change lets a failed pane recover on its next open, e.g. closing and reopening it. */
    readonly resetKey?: string | number | boolean | null
}

interface PaneErrorBoundaryState {
    readonly failure: Error | null
}

export class PaneErrorBoundary extends Component<PaneErrorBoundaryProps, PaneErrorBoundaryState> {
    state: PaneErrorBoundaryState = { failure: null }

    static getDerivedStateFromError(failure: unknown): PaneErrorBoundaryState {
        return { failure: failure instanceof Error ? failure : new Error(String(failure)) }
    }

    componentDidUpdate(previous: PaneErrorBoundaryProps) {
        if (this.state.failure === null) return
        if (previous.resetKey === this.props.resetKey) return
        this.setState({ failure: null })
    }

    private retry = () => {
        const { failure } = this.state
        if (failure !== null && isChunkLoadFailure(failure)) {
            window.location.reload()
            return
        }
        this.setState({ failure: null })
    }

    private close = () => {
        this.setState({ failure: null })
        this.props.onClose?.()
    }

    render() {
        const { failure } = this.state
        if (failure === null) return this.props.children

        if (this.props.chrome) {
            return <div aria-hidden="true" className="w-2 shrink-0 bg-surface-canvas" />
        }

        return (
            <div className="flex h-full min-h-0 flex-1 items-center justify-center bg-surface-background p-4">
                <div
                    role="alert"
                    className="w-full max-w-xs rounded-lg border border-border bg-surface-raised px-4 py-5 text-center shadow-surface">
                    <div className="mx-auto flex size-9 items-center justify-center rounded-full bg-state-failed/10 text-state-failed">
                        <InfoCircleIcon aria-hidden="true" className="size-4" />
                    </div>
                    <p className="mt-3 font-heading text-sm font-medium text-balance text-foreground">
                        {m.common_error_title()}
                    </p>
                    <p className="mt-1 text-xs/5 text-muted-foreground">
                        {m.common_error_description()}
                    </p>
                    <div className="mt-4 flex items-center justify-center gap-2">
                        <Button size="sm" onClick={this.retry}>
                            <RefreshIcon aria-hidden="true" />
                            {m.common_retry()}
                        </Button>
                        {this.props.onClose === undefined ? null : (
                            <Button size="sm" variant="ghost" onClick={this.close}>
                                {m.common_close()}
                            </Button>
                        )}
                    </div>
                </div>
            </div>
        )
    }
}
