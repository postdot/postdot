import { Button } from '@postdot/ui/components/button'
import { InfoCircleIcon } from '@solar-icons/react/linear/info-circle'
import { RefreshIcon } from '@solar-icons/react/linear/refresh'
import { Component, type ErrorInfo, type ReactNode } from 'react'

import { LazyChunkLoadError } from '@/lib/lazy-pane'
import * as m from '@/paraglide/messages.js'

/**
 * React hands an error to its boundary and never rethrows it, so the browser reporter's
 * `error` listener never sees it. The router reports what it catches through the same
 * channel (`router.tsx`), and `@postdot/browser-errors/reporter` turns the event into an
 * exception; the component stack rides along for whoever reads the event.
 */
function reportPaneFailure(error: unknown, componentStack: string | null | undefined) {
    if (typeof window === 'undefined') return
    const failure = error instanceof Error ? error : new Error(String(error))
    window.dispatchEvent(
        new CustomEvent('postdot:route-error', {
            detail: componentStack ? Object.assign(failure, { componentStack }) : failure,
        })
    )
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

    componentDidCatch(error: unknown, info: ErrorInfo) {
        reportPaneFailure(error, info.componentStack)
    }

    componentDidUpdate(previous: PaneErrorBoundaryProps) {
        if (this.state.failure === null) return
        if (previous.resetKey === this.props.resetKey) return
        this.setState({ failure: null })
    }

    private retry = () => {
        const { failure } = this.state
        if (failure instanceof LazyChunkLoadError) {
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
            <div className="flex h-full min-h-0 flex-1 items-center justify-center p-4">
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
