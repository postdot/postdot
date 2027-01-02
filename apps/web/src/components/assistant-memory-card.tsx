import {
    assistantMemoryStatementMaxLength,
    assistantMemoryUrlHosts,
    isAssistantMemorySnapshot,
    isProjectGuidelineSnapshot,
    projectGuidelineMaxLength,
    type AssistantBlock,
    type AssistantMemoryDecision,
    type AssistantMemoryScope,
} from '@postdot/core'
import type { PanelState } from '@postdot/core/assistant-conversation'
import { Button } from '@postdot/ui/components/button'
import { Checkbox } from '@postdot/ui/components/checkbox'
import { Textarea } from '@postdot/ui/components/textarea'
import { useState, type ReactNode } from 'react'

import { AssistantGesture } from '@/components/assistant-gesture'
import { useAssistantWorkspace } from '@/components/assistant-workspace-context'
import {
    assistantMemoryPreferencesPath,
    memoryScopeLabel,
    guidelineTopicLabel,
} from '@/lib/assistant-memory'
import { formatProjectDate } from '@/lib/date-time'
import { formatList } from '@/lib/format'
import * as m from '@/paraglide/messages.js'
import { getLocale } from '@/paraglide/runtime.js'

type MemorySavedBlock = Extract<AssistantBlock, { kind: 'memory-saved' | 'guideline-saved' }>

/** Whether a parked call is a memory card (ADR-106 §7) rather than an action approval. */
export function isMemoryApproval(approval: PanelState['approvals'][number]): boolean {
    return (
        isAssistantMemorySnapshot(approval.snapshot) ||
        isProjectGuidelineSnapshot(approval.snapshot)
    )
}

/** Opens Preferences > Assistant memory beside the conversation. */
export function AssistantMemoryPreferencesButton() {
    const workspace = useAssistantWorkspace()
    return (
        <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={() => void workspace.openBeside(assistantMemoryPreferencesPath)}>
            {m.memory_review()}
        </Button>
    )
}

/**
 * The memory card: renders only from the snapshot the server pinned. The person can reword the
 * entry and switch its scope; only their click commits it, and nothing is stored before.
 */
export function MemoryApprovalCard({
    approval,
    onDecide,
    preferences,
}: {
    readonly approval: PanelState['approvals'][number]
    readonly onDecide: (allow: boolean, edits: AssistantMemoryDecision) => Promise<void>
    /** The link to Preferences, shown on the opt-in card. */
    readonly preferences?: ReactNode
}) {
    const guideline = isProjectGuidelineSnapshot(approval.snapshot) ? approval.snapshot : null
    const snapshot = isAssistantMemorySnapshot(approval.snapshot)
        ? approval.snapshot
        : guideline === null
          ? null
          : {
                ...guideline,
                action: 'remember' as const,
                scope: 'project' as const,
                optIn: undefined,
                expiresAt: undefined,
                alternate: undefined,
                full: undefined,
                scopeEntries: undefined,
            }
    const [statement, setStatement] = useState(snapshot?.statement ?? '')
    const [scope, setScope] = useState<AssistantMemoryScope>(snapshot?.scope ?? 'all_projects')
    const [remove, setRemove] = useState<readonly string[]>([])
    const [pending, setPending] = useState<'save' | 'decline' | null>(null)
    if (snapshot === null) return null

    async function decide(allow: boolean) {
        if (snapshot === null) return
        setPending(allow ? 'save' : 'decline')
        const trimmed = statement.trim()
        const edits: AssistantMemoryDecision = allow
            ? {
                  ...(trimmed !== snapshot.statement ? { statement: trimmed } : {}),
                  ...(scope !== snapshot.scope ? { scope } : {}),
                  ...(remove.length > 0 ? { remove } : {}),
              }
            : {}
        try {
            await onDecide(allow, edits)
        } catch {
            setPending(null)
        }
    }

    if (snapshot.action === 'forget') {
        return (
            <section
                aria-label={m.memory_card_forget_title()}
                data-memory-card="forget"
                className="mt-4 rounded-md bg-surface-raised p-3">
                <div className="flex min-h-9 items-center gap-2.5 [--gesture-hole:var(--surface-raised)]">
                    <AssistantGesture gesture="waiting" />
                    <h3 className="text-sm font-medium">{m.memory_card_forget_title()}</h3>
                </div>
                <ul className="mt-2 space-y-1 text-sm">
                    {(snapshot.forget ?? []).map(entry => (
                        <li key={entry.id} className="break-words">
                            <bdi>{entry.statement}</bdi>
                            <span className="block text-xs text-muted-foreground">
                                {guidelineTopicLabel(entry.topic)}
                                {', '}
                                {memoryScopeLabel(
                                    entry.projectId === null ? 'all_projects' : 'project',
                                    entry.projectName
                                )}
                            </span>
                        </li>
                    ))}
                </ul>
                <div className="mt-3 flex flex-wrap items-center gap-2">
                    {pending === 'save' ? (
                        <p role="status" className="text-sm text-muted-foreground">
                            {m.memory_card_deleting()}
                        </p>
                    ) : (
                        <>
                            <Button
                                size="sm"
                                variant="destructive"
                                disabled={pending !== null}
                                onClick={() => void decide(true)}>
                                {m.common_delete()}
                            </Button>
                            <Button
                                size="sm"
                                variant="outline"
                                disabled={pending !== null}
                                onClick={() => void decide(false)}>
                                {m.memory_card_not_now()}
                            </Button>
                        </>
                    )}
                </div>
            </section>
        )
    }

    const project = snapshot.project
    const sameScope = scope === snapshot.scope
    const review = sameScope ? snapshot : snapshot.alternate
    const urlHosts = assistantMemoryUrlHosts(statement)
    const title =
        guideline !== null
            ? m.guideline_card_title({ project: guideline.project.name })
            : snapshot.optIn === 'installation'
              ? m.memory_card_opt_in_installation()
              : snapshot.optIn === 'person'
                ? m.memory_card_opt_in()
                : m.memory_card_title()
    const statementId = `memory-card-statement-${approval.callId}`
    const valid = statement.trim().length > 0
    return (
        <section
            aria-label={title}
            data-memory-card={guideline ? 'guideline' : 'remember'}
            className="mt-4 rounded-md bg-surface-raised p-3">
            <div className="flex min-h-9 items-center gap-2.5 [--gesture-hole:var(--surface-raised)]">
                <AssistantGesture gesture="waiting" />
                <h3 className="text-sm font-medium">{title}</h3>
            </div>
            {snapshot.optIn === undefined ? null : (
                <p className="mt-1 text-sm text-muted-foreground">
                    {m.memory_card_opt_in_explanation()}
                </p>
            )}
            <label className="sr-only" htmlFor={statementId}>
                {guideline ? m.guideline_statement() : m.memory_statement_label()}
            </label>
            <Textarea
                id={statementId}
                className="mt-2 min-h-16 text-sm"
                maxLength={
                    guideline ? projectGuidelineMaxLength : assistantMemoryStatementMaxLength
                }
                value={statement}
                disabled={pending !== null}
                onChange={event => setStatement(event.target.value)}
            />
            <p className="mt-1 text-xs text-muted-foreground">
                {formatList(
                    [
                        ...(snapshot.topic === undefined
                            ? []
                            : [guidelineTopicLabel(snapshot.topic)]),
                        ...(snapshot.channels !== undefined &&
                        snapshot.channels.length > 0 &&
                        sameScope
                            ? snapshot.channels.map(channel => channel.name)
                            : []),
                        ...(snapshot.expiresAt !== undefined && snapshot.expiresAt !== null
                            ? [
                                  m.memory_until({
                                      date: formatProjectDate(snapshot.expiresAt - 1, 'UTC'),
                                  }),
                              ]
                            : []),
                    ],
                    getLocale(),
                    'unit'
                )}
            </p>
            {guideline ? null : project === null ? (
                <p className="mt-2 text-sm text-muted-foreground">
                    {m.memory_scope_label()}
                    {': '}
                    {m.memory_scope_all()}
                </p>
            ) : (
                <fieldset className="mt-2" disabled={pending !== null}>
                    <legend className="sr-only">{m.memory_scope_label()}</legend>
                    <div className="inline-flex flex-wrap gap-1 rounded-md bg-surface-inset p-1">
                        {(['all_projects', 'project'] as const).map(option => (
                            <label
                                key={option}
                                className={`cursor-pointer rounded px-2.5 py-1 text-sm transition-colors focus-within:ring-3 focus-within:ring-ring/50 ${scope === option ? 'bg-surface-raised font-medium shadow-field' : 'text-muted-foreground hover:text-foreground'}`}>
                                <input
                                    type="radio"
                                    className="sr-only"
                                    name={`memory-card-scope-${approval.callId}`}
                                    value={option}
                                    checked={scope === option}
                                    onChange={() => {
                                        setScope(option)
                                        setRemove([])
                                    }}
                                />
                                <bdi>{memoryScopeLabel(option, project.name)}</bdi>
                            </label>
                        ))}
                    </div>
                </fieldset>
            )}
            {snapshot.basis ? (
                <p className="mt-2 text-sm break-words text-muted-foreground">
                    <bdi>{m.memory_basis({ text: snapshot.basis })}</bdi>
                </p>
            ) : null}
            {urlHosts.length > 0 ? (
                <p className="mt-1 text-sm break-all text-muted-foreground">
                    {m.memory_card_links({ hosts: formatList(urlHosts, getLocale(), 'unit') })}
                </p>
            ) : null}
            {review !== undefined && review.replaces.length > 0 ? (
                <div className="mt-2 text-sm">
                    <p className="text-muted-foreground">{m.memory_card_replaces()}</p>
                    <ul className="mt-1 space-y-1">
                        {review.replaces.map(entry => (
                            <li key={entry.id} className="break-words line-through">
                                <bdi>{entry.statement}</bdi>
                            </li>
                        ))}
                    </ul>
                </div>
            ) : null}
            {review?.full ? (
                <fieldset className="mt-2 text-sm" disabled={pending !== null}>
                    <legend className="text-muted-foreground">{m.memory_card_full()}</legend>
                    <ul className="mt-1 space-y-1">
                        {(review.scopeEntries ?? []).map(entry => (
                            <li key={entry.id}>
                                <label className="flex cursor-pointer items-start gap-2">
                                    <Checkbox
                                        className="mt-0.5 shrink-0"
                                        checked={remove.includes(entry.id)}
                                        disabled={pending !== null}
                                        onCheckedChange={() =>
                                            setRemove(current =>
                                                current.includes(entry.id)
                                                    ? current.filter(id => id !== entry.id)
                                                    : [...current, entry.id]
                                            )
                                        }
                                    />
                                    <bdi
                                        className={`break-words ${remove.includes(entry.id) ? 'line-through' : ''}`}>
                                        {entry.statement}
                                    </bdi>
                                </label>
                            </li>
                        ))}
                    </ul>
                </fieldset>
            ) : null}
            <div className="mt-3 flex flex-wrap items-center gap-2">
                {pending === 'save' ? (
                    <p role="status" className="text-sm text-muted-foreground">
                        {guideline ? m.guideline_updating() : m.memory_card_saving()}
                    </p>
                ) : (
                    <>
                        <Button
                            size="sm"
                            disabled={pending !== null || !valid}
                            onClick={() => void decide(true)}>
                            {m.memory_card_save()}
                        </Button>
                        <Button
                            size="sm"
                            variant="outline"
                            disabled={pending !== null}
                            onClick={() => void decide(false)}>
                            {m.memory_card_not_now()}
                        </Button>
                    </>
                )}
                {snapshot.optIn === undefined || preferences === undefined ? null : (
                    <div className="ms-auto">{preferences}</div>
                )}
            </div>
        </section>
    )
}

/** "Saved to your memory" with Undo, shown where the card was (ADR-106 §7). */
export function AssistantMemorySaved({
    block,
    onUndo,
    preferences,
}: {
    readonly block: MemorySavedBlock
    readonly onUndo: () => Promise<boolean>
    readonly preferences?: ReactNode
}) {
    const guideline = block.kind === 'guideline-saved'
    const [state, setState] = useState<'saved' | 'undoing' | 'undone' | 'failed'>('saved')
    async function undo() {
        setState('undoing')
        setState((await onUndo().catch(() => false)) ? 'undone' : 'failed')
    }
    return (
        <div
            data-assistant-block={block.kind}
            className="min-w-0 rounded-md bg-surface-raised p-3 text-sm">
            <p className="font-medium" role="status">
                {guideline
                    ? state === 'undone'
                        ? m.guideline_undone()
                        : m.guideline_saved()
                    : state === 'undone'
                      ? m.memory_undone()
                      : m.memory_saved()}
            </p>
            <p
                className={`mt-1 break-words text-muted-foreground ${state === 'undone' ? 'line-through' : ''}`}>
                <bdi>{block.statement}</bdi>
                {', '}
                <bdi>
                    {guideline
                        ? block.projectName
                        : memoryScopeLabel(block.scope, block.projectName)}
                </bdi>
            </p>
            {state === 'failed' ? (
                <p className="mt-1 text-destructive-foreground" role="alert">
                    {guideline ? m.guideline_undo_failed() : m.memory_undo_failed()}
                </p>
            ) : null}
            <div className="mt-2 flex flex-wrap items-center gap-2">
                {state === 'undone' || state === 'failed' ? null : (
                    <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={state === 'undoing'}
                        onClick={() => void undo()}>
                        {m.common_undo()}
                    </Button>
                )}
                {preferences}
            </div>
        </div>
    )
}
