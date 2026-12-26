import type { ComposerAssistProposal } from '@postdot/core'
import { useEffect, useRef, useState } from 'react'

import {
    ComposerAssistMenu,
    ComposerAssistProposalCard,
    ComposerAssistWorking,
    type ComposerAssistActionRequest,
} from '@/components/composer-assist'
import {
    ComposerAssistError,
    requestComposerAssistProposal,
    saveComposerAssistPreference,
    useComposerAssistStatus,
} from '@/lib/composer-assist'
import { composerAssistInlineAcceptRefused } from '@/lib/composer-assist-guards'
import * as m from '@/paraglide/messages.js'

/**
 * Writing help for one plain text field outside the main composer text: a thread reply
 * or the first-comment box. The spark and the proposal card are the composer's own; the
 * accept writes the suggestion back through the field's own change handler, after the
 * same snapshot check the composer makes — the text must still be the text the proposal
 * was asked for, in the same project, with writing help still on.
 */
export function InlineComposerAssist({
    projectId,
    text,
    disabled,
    onAccept,
    testId,
}: {
    readonly projectId: string
    readonly text: string
    readonly disabled: boolean
    readonly onAccept: (text: string) => void
    readonly testId?: string
}) {
    const status = useComposerAssistStatus()
    const available = status.data?.available === true && status.data?.optedOut === false
    const [proposal, setProposal] = useState<ComposerAssistProposal | null>(null)
    const [pending, setPending] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const last = useRef<{
        projectId: string
        text: string
        request: ComposerAssistActionRequest
    } | null>(null)
    const runId = useRef(0)
    const currentProject = useRef(projectId)
    currentProject.current = projectId

    useEffect(() => {
        runId.current++
        setPending(false)
        setProposal(null)
        setError(null)
        last.current = null
    }, [projectId])

    function refuseStale() {
        runId.current++
        setPending(false)
        setProposal(null)
        setError(m.composer_assist_failed())
        last.current = null
    }

    async function run(request: ComposerAssistActionRequest) {
        if (text.trim() === '') return
        const run = ++runId.current
        setPending(true)
        setError(null)
        last.current = { projectId, text, request }
        try {
            const answer = await requestComposerAssistProposal({
                action: request.action,
                projectId,
                scope: { kind: 'shared' },
                field: 'body',
                text,
                ...(request.tone === undefined ? {} : { tone: request.tone }),
                ...(request.targetLanguage === undefined
                    ? {}
                    : { targetLanguage: request.targetLanguage }),
                ...(request.instruction === undefined ? {} : { instruction: request.instruction }),
            })
            if (run !== runId.current) return
            if (currentProject.current !== projectId) return
            if (answer.kind !== 'single') return
            const fresh = await status.refetch()
            if (run !== runId.current || currentProject.current !== projectId) return
            if (fresh.data?.optedOut === true) return
            setProposal(answer)
        } catch (caught) {
            if (run !== runId.current) return
            if (currentProject.current === projectId) {
                setError(
                    caught instanceof ComposerAssistError
                        ? caught.message
                        : m.composer_assist_failed()
                )
            }
        } finally {
            if (run === runId.current) setPending(false)
        }
    }

    function accept(accepted: string) {
        const snapshot = last.current
        if (snapshot === null || proposal === null || proposal.kind !== 'single') return
        if (
            snapshot.projectId !== projectId ||
            composerAssistInlineAcceptRefused({
                snapshotText: snapshot.text,
                currentText: text,
                proposalOriginalText: proposal.originalText,
                optedOut: status.data?.optedOut === true,
                writable: !disabled,
            })
        )
            return refuseStale()
        onAccept(accepted)
        setProposal(null)
        setError(null)
        last.current = null
    }

    function retry() {
        const snapshot = last.current
        if (snapshot !== null) void run(snapshot.request)
    }

    async function toggleOptOut() {
        const next = !(status.data?.optedOut ?? false)
        try {
            await saveComposerAssistPreference(next)
        } catch (caught) {
            setError(
                caught instanceof ComposerAssistError ? caught.message : m.composer_assist_failed()
            )
            return
        }
        runId.current++
        setPending(false)
        await status.refetch()
        if (next) {
            setProposal(null)
            setError(null)
            last.current = null
        }
    }

    const showSpark = available && !disabled && text.trim() !== ''
    if (projectId === '' || (!available && proposal === null && !pending)) return null

    const usageCount = Object.values(status.data?.usage ?? {}).reduce(
        (total, count) => total + count,
        0
    )
    return (
        <div
            data-testid={testId}
            className={proposal === null && !pending ? 'contents' : undefined}>
            {showSpark ? (
                <ComposerAssistMenu
                    pending={pending}
                    optedOut={status.data?.optedOut === true}
                    onToggleOptOut={() => void toggleOptOut()}
                    usageCount={usageCount}
                    onAction={request => void run(request)}
                />
            ) : null}
            {pending ? <ComposerAssistWorking /> : null}
            {proposal !== null ? (
                <ComposerAssistProposalCard
                    proposal={proposal}
                    pending={pending}
                    error={error}
                    onAccept={accept}
                    onRetry={retry}
                    onDismiss={() => {
                        runId.current++
                        setPending(false)
                        setProposal(null)
                        setError(null)
                        last.current = null
                    }}
                />
            ) : error !== null ? (
                <p role="alert" className="mt-1 text-xs text-destructive-foreground">
                    {error}
                </p>
            ) : null}
        </div>
    )
}
