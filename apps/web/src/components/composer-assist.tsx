import type {
    ComposerAssistAction,
    ComposerAssistProposal,
    ComposerAssistTone,
    ComposerAssistWarning,
} from '@postdot/core'
import { Button } from '@postdot/ui/components/button'
import { IconButton } from '@postdot/ui/components/icon-button'
import { Popover, PopoverContent, PopoverTrigger } from '@postdot/ui/components/popover'
import { Textarea } from '@postdot/ui/components/textarea'
import { cn } from '@postdot/ui/lib/utils'
import { Star2Icon } from '@solar-icons/react/linear/star-2'
import { useState } from 'react'

import { useLanguage } from '@/lib/i18n'
import { listLanguageOptions } from '@/lib/languages'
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
            return m.composer_assist_tone_professional()
        case 'casual':
            return m.composer_assist_tone_casual()
        case 'enthusiastic':
            return m.composer_assist_tone_enthusiastic()
        case 'serious':
            return m.composer_assist_tone_serious()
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
}: {
    readonly onAction: (request: ComposerAssistActionRequest) => void
    readonly pending: boolean
    readonly optedOut: boolean
    readonly onToggleOptOut: () => void
    readonly usageCount?: number
    readonly align?: 'start' | 'end'
}) {
    const { locale } = useLanguage()
    const [open, setOpen] = useState(false)
    const [view, setView] = useState<'main' | 'tone' | 'translate'>('main')

    function act(request: ComposerAssistActionRequest) {
        setOpen(false)
        setView('main')
        onAction(request)
    }

    const languages = listLanguageOptions(locale).slice(0, 40)

    return (
        <Popover
            open={open}
            onOpenChange={next => {
                setOpen(next)
                if (!next) setView('main')
            }}>
            <PopoverTrigger
                render={
                    <IconButton
                        type="button"
                        variant="ghost"
                        size="icon-xs"
                        disabled={pending}
                        label={m.composer_assist_spark()}
                    />
                }>
                <Star2Icon aria-hidden="true" />
            </PopoverTrigger>
            <PopoverContent align={align} className="w-64 p-2">
                {view === 'main' ? (
                    <div role="menu" aria-label={m.composer_assist_spark()}>
                        <MenuItem
                            label={m.composer_assist_improve()}
                            disabled={pending}
                            onClick={() => act({ action: 'improve' })}
                        />
                        <MenuItem
                            label={m.composer_assist_fix_grammar()}
                            disabled={pending}
                            onClick={() => act({ action: 'fix-grammar' })}
                        />
                        <MenuItem
                            label={m.composer_assist_shorten()}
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
                            label={m.composer_assist_translate()}
                            disabled={pending}
                            onClick={() => setView('translate')}
                        />
                        <MenuItem
                            label={m.composer_assist_adapt_channel()}
                            disabled={pending}
                            onClick={() => act({ action: 'adapt-channel' })}
                        />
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
                                    {m.composer_assist_usage({ count: usageCount })}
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
                    <div role="menu" aria-label={m.composer_assist_translate()}>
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
}

function WarningList({ warnings }: { readonly warnings: readonly ComposerAssistWarning[] }) {
    if (warnings.length === 0) return null
    return (
        <ul className="mt-2 space-y-1">
            {warnings.map((warning, index) => (
                <li key={index} className="text-xs text-muted-foreground">
                    {warning.code === 'over-limit'
                        ? m.composer_assist_warning_over_limit({
                              channel: warning.channelName ?? '',
                          })
                        : warning.code === 'links-changed'
                          ? m.composer_assist_warning_links()
                          : m.composer_assist_warning_mentions()}
                </li>
            ))}
        </ul>
    )
}

/**
 * The proposal card. Current and suggested text sit side by side; Accept applies the
 * suggestion (or the edited text), Edit turns the suggestion pane into a field, Try again
 * asks the model once more, Dismiss drops the proposal. Nothing applies by itself.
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
}: {
    readonly proposal: ComposerAssistProposal
    readonly pending: boolean
    readonly error: string | null
    readonly onAccept: (text: string) => void
    readonly onAcceptVersion?: (targetId: string, text: string) => void
    readonly onAcceptAll?: () => void
    readonly onRetry: () => void
    readonly onDismiss: () => void
}) {
    const [editing, setEditing] = useState(false)
    const [edited, setEdited] = useState('')

    if (proposal.kind === 'adapt') {
        return (
            <div
                data-testid="composer-assist-proposal"
                className="mt-3 rounded-xl bg-surface-field p-4 shadow-surface">
                <p className="text-sm font-medium">{m.composer_assist_proposal_title()}</p>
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
                            <p className="mt-1 whitespace-pre-wrap rounded-md bg-surface-inset p-2 text-sm">
                                {version.proposedText}
                            </p>
                            <WarningList warnings={version.warnings} />
                        </li>
                    ))}
                </ul>
                {error !== null ? (
                    <p role="alert" className="mt-2 text-xs text-destructive">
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
                </div>
            </div>
        )
    }

    const shown = editing ? edited : proposal.proposedText
    return (
        <div
            data-testid="composer-assist-proposal"
            className="mt-3 rounded-xl bg-surface-field p-4 shadow-surface">
            <p className="text-sm font-medium">{m.composer_assist_proposal_title()}</p>
            <div className="mt-2 grid gap-3 page-sm:grid-cols-2">
                <div>
                    <p className="text-xs text-muted-foreground">{m.composer_assist_current()}</p>
                    <p className="mt-1 whitespace-pre-wrap rounded-md bg-surface-inset p-2 text-sm">
                        {proposal.originalText}
                    </p>
                </div>
                <div>
                    <p className="text-xs text-muted-foreground">
                        {m.composer_assist_suggestion()}
                    </p>
                    {editing ? (
                        <Textarea
                            aria-label={m.composer_assist_suggestion()}
                            value={edited}
                            onChange={event => setEdited(event.target.value)}
                            rows={4}
                            className="mt-1"
                        />
                    ) : (
                        <p className="mt-1 whitespace-pre-wrap rounded-md bg-surface-inset p-2 text-sm">
                            {proposal.proposedText}
                        </p>
                    )}
                </div>
            </div>
            <WarningList warnings={proposal.warnings} />
            {error !== null ? (
                <p role="alert" className="mt-2 text-xs text-destructive">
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
