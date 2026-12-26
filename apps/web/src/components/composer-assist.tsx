import type {
    ComposerAssistAction,
    ComposerAssistProposal,
    ComposerAssistTone,
    ComposerAssistWarning,
} from '@postdot/core'
import { Button } from '@postdot/ui/components/button'
import { IconButton } from '@postdot/ui/components/icon-button'
import { Input } from '@postdot/ui/components/input'
import { Popover, PopoverContent, PopoverTrigger } from '@postdot/ui/components/popover'
import { Textarea } from '@postdot/ui/components/textarea'
import { cn } from '@postdot/ui/lib/utils'
import { MagicWand3Icon } from '@solar-icons/react/linear/magic-wand-3'
import { useState } from 'react'
import { createPortal } from 'react-dom'

import { composerAssistDiff, composerAssistDisplaySegments } from '@/lib/composer-assist-diff'
import { useLanguage } from '@/lib/i18n'
import { listLanguageOptions } from '@/lib/languages'
import { formatMessageNumber } from '@/lib/message-number'
import * as m from '@/paraglide/messages.js'

/**
 * Composer writing help surfaces: the spark menu that asks for a proposal, and the
 * proposal card that shows it. Both are proposal-only: nothing here edits the text,
 * the composer applies an accept through its own reducer actions.
 */

export interface ComposerAssistActionRequest {
    readonly action: ComposerAssistAction
    readonly tone?: ComposerAssistTone
    readonly targetLanguage?: string
    /** custom only: what the person asked for, in their own words. */
    readonly instruction?: string
}

const toneOptions: readonly ComposerAssistTone[] = [
    'professional',
    'casual',
    'enthusiastic',
    'serious',
]

function toneLabel(tone: ComposerAssistTone): string {
    switch (tone) {
        case 'professional':
            return m.composer_assist_tone_professional_label()
        case 'casual':
            return m.composer_assist_tone_casual_label()
        case 'enthusiastic':
            return m.composer_assist_tone_enthusiastic_label()
        case 'serious':
            return m.composer_assist_tone_serious_label()
    }
}

function MenuItem({
    label,
    onClick,
    disabled,
}: {
    readonly label: string
    readonly onClick: () => void
    readonly disabled?: boolean
}) {
    return (
        <button
            type="button"
            role="menuitem"
            disabled={disabled}
            onClick={onClick}
            className="block w-full rounded-md px-3 py-2 text-left text-sm hover:bg-surface-inset disabled:opacity-50">
            {label}
        </button>
    )
}

export function ComposerAssistMenu({
    onAction,
    pending,
    optedOut,
    onToggleOptOut,
    usageCount,
    align = 'start',
    triggerContainer,
    triggerTestId,
    showSelectionHint,
    adaptAvailable = false,
}: {
    readonly onAction: (request: ComposerAssistActionRequest) => void
    readonly pending: boolean
    readonly optedOut: boolean
    readonly onToggleOptOut: () => void
    readonly usageCount?: number
    readonly align?: 'start' | 'end'
    /** The editor's own toolbar row, inside the field, when the spark lives there. */
    readonly triggerContainer?: HTMLElement | null
    readonly triggerTestId?: string
    readonly showSelectionHint?: boolean
    /** Adapt rewrites whole channel bodies only; the composer enables it just there. */
    readonly adaptAvailable?: boolean
}) {
    const { locale } = useLanguage()
    const [open, setOpen] = useState(false)
    const [view, setView] = useState<'main' | 'tone' | 'translate'>('main')
    const [customInstruction, setCustomInstruction] = useState('')

    function act(request: ComposerAssistActionRequest) {
        setOpen(false)
        setView('main')
        setCustomInstruction('')
        onAction(request)
    }

    function submitCustom() {
        const instruction = customInstruction.trim()
        if (instruction === '') return
        act({ action: 'custom', instruction })
    }

    const languages = listLanguageOptions(locale).slice(0, 40)

    const menu = (
        <Popover
            open={open}
            onOpenChange={next => {
                setOpen(next)
                if (!next) {
                    setView('main')
                    setCustomInstruction('')
                }
            }}>
            <PopoverTrigger
                render={
                    <IconButton
                        type="button"
                        variant="ghost"
                        size="icon-xs"
                        disabled={pending}
                        label={m.composer_assist_spark_label()}
                    />
                }>
                <MagicWand3Icon aria-hidden="true" />
            </PopoverTrigger>
            <PopoverContent align={align} className="w-64 p-2">
                {view === 'main' ? (
                    <div role="menu" aria-label={m.composer_assist_spark_label()}>
                        <MenuItem
                            label={m.composer_assist_improve_label()}
                            disabled={pending}
                            onClick={() => act({ action: 'improve' })}
                        />
                        <MenuItem
                            label={m.composer_assist_fix_grammar_label()}
                            disabled={pending}
                            onClick={() => act({ action: 'fix-grammar' })}
                        />
                        <MenuItem
                            label={m.composer_assist_shorten_label()}
                            disabled={pending}
                            onClick={() => act({ action: 'shorten' })}
                        />
                        <MenuItem
                            label={m.composer_assist_fit_channel()}
                            disabled={pending}
                            onClick={() => act({ action: 'fit-channel' })}
                        />
                        <MenuItem
                            label={m.composer_assist_change_tone()}
                            disabled={pending}
                            onClick={() => setView('tone')}
                        />
                        <MenuItem
                            label={m.composer_assist_translate_label()}
                            disabled={pending}
                            onClick={() => setView('translate')}
                        />
                        {adaptAvailable ? (
                            <MenuItem
                                label={m.composer_assist_adapt_channel()}
                                disabled={pending}
                                onClick={() => act({ action: 'adapt-channel' })}
                            />
                        ) : null}
                        <form
                            className="mt-1 border-t border-border px-3 pt-2"
                            onSubmit={event => {
                                event.preventDefault()
                                submitCustom()
                            }}>
                            <div className="flex items-center gap-1.5">
                                <Input
                                    aria-label={m.composer_assist_custom_placeholder()}
                                    value={customInstruction}
                                    disabled={pending}
                                    maxLength={500}
                                    placeholder={m.composer_assist_custom_placeholder()}
                                    onChange={event => setCustomInstruction(event.target.value)}
                                    className="h-8 min-w-0 flex-1 text-sm"
                                />
                                <Button
                                    type="submit"
                                    size="sm"
                                    disabled={pending || customInstruction.trim() === ''}>
                                    {m.composer_assist_custom_submit()}
                                </Button>
                            </div>
                        </form>
                        <div className="mt-1 border-t border-border pt-1">
                            <MenuItem
                                label={
                                    optedOut
                                        ? m.composer_assist_turn_on()
                                        : m.composer_assist_turn_off()
                                }
                                onClick={() => {
                                    setOpen(false)
                                    onToggleOptOut()
                                }}
                            />
                            {usageCount !== undefined && usageCount > 0 ? (
                                <p className="px-3 pb-1 text-xs text-muted-foreground">
                                    {m.composer_assist_usage({
                                        count: formatMessageNumber(usageCount),
                                    })}
                                </p>
                            ) : null}
                        </div>
                    </div>
                ) : null}
                {view === 'tone' ? (
                    <div role="menu" aria-label={m.composer_assist_change_tone()}>
                        <MenuItem
                            label={m.composer_assist_back()}
                            onClick={() => setView('main')}
                        />
                        {toneOptions.map(tone => (
                            <MenuItem
                                key={tone}
                                label={toneLabel(tone)}
                                disabled={pending}
                                onClick={() => act({ action: 'change-tone', tone })}
                            />
                        ))}
                    </div>
                ) : null}
                {view === 'translate' ? (
                    <div role="menu" aria-label={m.composer_assist_translate_label()}>
                        <MenuItem
                            label={m.composer_assist_back()}
                            onClick={() => setView('main')}
                        />
                        <div className="max-h-64 overflow-y-auto">
                            {languages.map(option => (
                                <MenuItem
                                    key={option.tag}
                                    label={option.nativeLabel}
                                    disabled={pending}
                                    onClick={() =>
                                        act({ action: 'translate', targetLanguage: option.tag })
                                    }
                                />
                            ))}
                        </div>
                    </div>
                ) : null}
            </PopoverContent>
        </Popover>
    )

    if (!triggerContainer) return menu
    return createPortal(
        <span className="contents" data-testid={triggerTestId}>
            {menu}
            {showSelectionHint ? (
                <span className="text-xs text-muted-foreground">
                    {m.composer_assist_selection()}
                </span>
            ) : null}
        </span>,
        triggerContainer
    )
}

/**
 * One text with the changes marked inside it: deleted words struck through, inserted
 * words underlined, both in muted tones. Long texts scroll inside the area. The clean
 * view shows the proposed text alone.
 */
function DiffText({
    original,
    proposed,
    view,
}: {
    readonly original: string
    readonly proposed: string
    readonly view: 'diff' | 'clean'
}) {
    if (view === 'clean') {
        return (
            <p className="mt-1 max-h-64 overflow-y-auto whitespace-pre-wrap rounded-md bg-surface-inset p-2 text-sm">
                {proposed}
            </p>
        )
    }
    const segments = composerAssistDisplaySegments(composerAssistDiff(original, proposed))
    return (
        <p className="mt-1 max-h-64 overflow-y-auto whitespace-pre-wrap rounded-md bg-surface-inset p-2 text-sm">
            {segments.map((segment, index) =>
                segment.type === 'delete' ? (
                    <span
                        key={index}
                        className="text-muted-foreground line-through decoration-muted-foreground/60">
                        {segment.text}
                    </span>
                ) : segment.type === 'insert' ? (
                    <span
                        key={index}
                        className="underline decoration-muted-foreground/70 underline-offset-2">
                        {segment.text}
                    </span>
                ) : (
                    <span key={index}>{segment.text}</span>
                )
            )}
        </p>
    )
}

function warningText(warning: ComposerAssistWarning): string {
    switch (warning.code) {
        case 'over-limit':
            return m.composer_assist_warning_over_limit({ channel: warning.channelName ?? '' })
        case 'links-changed':
            if (warning.from !== undefined && warning.to !== undefined) {
                return m.composer_assist_warning_link_changed({
                    from: warning.from,
                    to: warning.to,
                })
            }
            if (warning.from !== undefined) {
                return m.composer_assist_warning_link_removed({ from: warning.from })
            }
            if (warning.to !== undefined) {
                return m.composer_assist_warning_link_added({ to: warning.to })
            }
            return m.composer_assist_warning_links()
        case 'mentions-changed':
            return m.composer_assist_warning_mentions()
    }
}

function WarningList({ warnings }: { readonly warnings: readonly ComposerAssistWarning[] }) {
    if (warnings.length === 0) return null
    return (
        <ul className="mt-2 space-y-1">
            {warnings.map((warning, index) => (
                <li key={index} className="text-xs text-muted-foreground">
                    {warningText(warning)}
                </li>
            ))}
        </ul>
    )
}

/**
 * The proposal card. One text with the changes marked inside it, and a toggle to see the
 * clean result; per channel when adapting. Accept applies the suggestion (or the edited
 * text), Edit turns the suggestion into a field, Try again asks the model once more,
 * Dismiss drops the proposal. Nothing applies by itself.
 */
export function ComposerAssistProposalCard({
    proposal,
    pending,
    error,
    onAccept,
    onAcceptVersion,
    onAcceptAll,
    onRetry,
    onDismiss,
    onContinueInAssistant,
}: {
    readonly proposal: ComposerAssistProposal
    readonly pending: boolean
    readonly error: string | null
    readonly onAccept: (text: string) => void
    readonly onAcceptVersion?: (targetId: string, text: string) => void
    readonly onAcceptAll?: () => void
    readonly onRetry: () => void
    readonly onDismiss: () => void
    /** Carries this proposal into the Assistant; absent when the Assistant is unavailable. */
    readonly onContinueInAssistant?: () => void
}) {
    const [editing, setEditing] = useState(false)
    const [edited, setEdited] = useState('')
    const [view, setView] = useState<'diff' | 'clean'>('diff')

    const viewToggle = (
        <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => setView(current => (current === 'diff' ? 'clean' : 'diff'))}>
            {view === 'diff'
                ? m.composer_assist_show_clean_text()
                : m.composer_assist_show_changes()}
        </Button>
    )

    if (proposal.kind === 'adapt') {
        return (
            <div
                data-testid="composer-assist-proposal"
                className="mt-3 rounded-xl bg-surface-field p-4 shadow-surface">
                <div className="flex items-center justify-between gap-2">
                    <p className="text-sm font-medium">{m.composer_assist_proposal_title()}</p>
                    {viewToggle}
                </div>
                <ul className="mt-2 space-y-3">
                    {proposal.versions.map(version => (
                        <li key={version.targetId}>
                            <div className="flex items-center justify-between gap-2">
                                <p className="text-xs text-muted-foreground">
                                    {version.channelName}
                                </p>
                                {onAcceptVersion ? (
                                    <Button
                                        type="button"
                                        variant="ghost"
                                        size="sm"
                                        disabled={pending}
                                        onClick={() =>
                                            onAcceptVersion(version.targetId, version.proposedText)
                                        }>
                                        {m.composer_assist_accept()}
                                    </Button>
                                ) : null}
                            </div>
                            <DiffText
                                original={proposal.originalText}
                                proposed={version.proposedText}
                                view={view}
                            />
                            <WarningList warnings={version.warnings} />
                        </li>
                    ))}
                </ul>
                {error !== null ? (
                    <p role="alert" className="mt-2 text-xs text-destructive-foreground">
                        {error}
                    </p>
                ) : null}
                <div className="mt-3 flex flex-wrap gap-2">
                    {onAcceptAll ? (
                        <Button type="button" size="sm" disabled={pending} onClick={onAcceptAll}>
                            {m.composer_assist_accept_all()}
                        </Button>
                    ) : null}
                    <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        disabled={pending}
                        onClick={onRetry}>
                        {m.composer_assist_try_again()}
                    </Button>
                    <Button type="button" variant="ghost" size="sm" onClick={onDismiss}>
                        {m.composer_assist_dismiss()}
                    </Button>
                    {onContinueInAssistant ? (
                        <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            disabled={pending}
                            onClick={onContinueInAssistant}>
                            {m.composer_bridge_continue_in_assistant()}
                        </Button>
                    ) : null}
                </div>
            </div>
        )
    }

    const shown = editing ? edited : proposal.proposedText
    return (
        <div
            data-testid="composer-assist-proposal"
            className="mt-3 rounded-xl bg-surface-field p-4 shadow-surface">
            <div className="flex items-center justify-between gap-2">
                <p className="text-sm font-medium">{m.composer_assist_proposal_title()}</p>
                {viewToggle}
            </div>
            {proposal.instruction ? (
                <p className="mt-1 text-xs text-muted-foreground">
                    {m.composer_assist_your_instruction({ instruction: proposal.instruction })}
                </p>
            ) : null}
            {editing ? (
                <Textarea
                    aria-label={m.composer_assist_suggestion_label()}
                    value={edited}
                    onChange={event => setEdited(event.target.value)}
                    rows={4}
                    className="mt-2"
                />
            ) : (
                <DiffText
                    original={proposal.originalText}
                    proposed={proposal.proposedText}
                    view={view}
                />
            )}
            <WarningList warnings={proposal.warnings} />
            {error !== null ? (
                <p role="alert" className="mt-2 text-xs text-destructive-foreground">
                    {error}
                </p>
            ) : null}
            <div className="mt-3 flex flex-wrap gap-2">
                <Button type="button" size="sm" disabled={pending} onClick={() => onAccept(shown)}>
                    {m.composer_assist_accept()}
                </Button>
                <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={pending}
                    onClick={() => {
                        if (editing) setEditing(false)
                        else {
                            setEdited(proposal.proposedText)
                            setEditing(true)
                        }
                    }}>
                    {m.composer_assist_edit()}
                </Button>
                <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={pending}
                    onClick={onRetry}>
                    {m.composer_assist_try_again()}
                </Button>
                <Button type="button" variant="ghost" size="sm" onClick={onDismiss}>
                    {m.composer_assist_dismiss()}
                </Button>
                {onContinueInAssistant ? (
                    <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        disabled={pending}
                        onClick={onContinueInAssistant}>
                        {m.composer_bridge_continue_in_assistant()}
                    </Button>
                ) : null}
            </div>
        </div>
    )
}

export function ComposerAssistWorking() {
    return (
        <p role="status" className={cn('mt-2 text-xs text-muted-foreground')}>
            {m.composer_assist_working()}
        </p>
    )
}
