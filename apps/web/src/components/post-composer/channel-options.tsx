import {
    isAiLabelPath,
    isChannelOptionField,
    mediaLimitOf,
    QUOTE_APPROVAL_POLICY_PATH,
    QUOTE_URL_PATH,
    readThreadContinuations,
    remindsOfAiLabel,
} from '@postdot/core'
import { Button } from '@postdot/ui/components/button'
import { Popover, PopoverContent, PopoverTrigger } from '@postdot/ui/components/popover'
import { cn } from '@postdot/ui/lib/utils'
import { AddIcon } from '@solar-icons/react/linear/add'
import { AltArrowDownIcon } from '@solar-icons/react/linear/alt-arrow-down'

import { optionLabel, TargetFieldControl } from '@/components/publication-target-field-control'
import { useLanguage } from '@/lib/i18n'
import {
    getTargetEditorFields,
    readTargetField,
    updateTargetField,
    type TargetEditorField,
    type TargetEditorPrimitive,
} from '@/lib/target-editor'
import { validationField } from '@/lib/target-validation'
import * as m from '@/paraglide/messages.js'
import type { ProviderFieldContext } from '@/providers/contract'
import { providerField } from '@/providers/registry'

import { ThreadOverflowSplit } from './thread-overflow-split'
import { ThreadSplitSuggestion, type ThreadSplitPost } from './thread-split'
import { useMediaReferences } from './use-media-references'

const SUMMARY_LENGTH = 28

/** Fields a person sets while writing: shown as chips under the text, never folded away. */
export function isChannelOption(field: TargetEditorField): boolean {
    return isChannelOptionField(field)
}

/**
 * A channel's own options (visibility, content warning, poll, language...) as one row of
 * chips under the post text. Each chip names the option and its value; it opens the
 * option's control in place.
 */
export function ChannelOptions({
    fields,
    allFields,
    target,
    validationIssues,
    publicationId,
    disabled,
    onTargetChange,
    context,
    quoteUnavailable,
}: {
    readonly context?: ProviderFieldContext
    readonly fields: readonly TargetEditorField[]
    readonly allFields: readonly TargetEditorField[]
    readonly target: Readonly<Record<string, unknown>>
    readonly validationIssues: readonly Record<string, unknown>[]
    readonly publicationId: string
    readonly disabled: boolean
    readonly quoteUnavailable?: string
    readonly onTargetChange: (target: Record<string, unknown>) => void
}) {
    useLanguage()
    if (fields.length === 0) return null
    return (
        <div
            role="group"
            aria-label={m.channel_options()}
            className="flex flex-wrap items-center gap-1.5"
            data-channel-options>
            {fields.map(field => {
                const value = readTargetField(target, field.path)
                const unavailable =
                    field.path === QUOTE_URL_PATH || field.path === QUOTE_APPROVAL_POLICY_PATH
                        ? quoteUnavailable
                        : undefined
                const invalid = validationIssues.some(
                    issue => validationField(allFields, issue) === field
                )
                const fieldId = `channel-option-${publicationId}-${field.bindingId}`
                return (
                    <Popover key={field.path}>
                        <PopoverTrigger
                            render={
                                <Button
                                    type="button"
                                    variant="outline"
                                    size="xs"
                                    // A quote set before quotes went off stays removable.
                                    disabled={disabled || (Boolean(unavailable) && unset(value))}
                                    title={unavailable}
                                    aria-label={
                                        unavailable ? `${field.label}. ${unavailable}` : undefined
                                    }
                                    aria-invalid={invalid || undefined}
                                    data-channel-option={field.path}
                                    className={cn(
                                        'h-7 max-w-full gap-1.5 rounded-full px-2.5 font-normal',
                                        !unset(value) && 'bg-muted',
                                        invalid && 'border-destructive text-destructive-foreground'
                                    )}
                                />
                            }>
                            {unset(value) && field.kind.startsWith('provider:') ? (
                                // An absent block (a poll) is added, not set to a default.
                                <>
                                    <AddIcon aria-hidden="true" className="size-3 shrink-0" />
                                    <span>{field.label}</span>
                                </>
                            ) : (
                                <>
                                    <span className="text-muted-foreground">{field.label}</span>
                                    <span className="truncate">
                                        {summarize(field, value, target)}
                                    </span>
                                    <AltArrowDownIcon
                                        aria-hidden="true"
                                        className="size-3 shrink-0 text-muted-foreground"
                                    />
                                </>
                            )}
                        </PopoverTrigger>
                        <PopoverContent className="w-80 max-w-[calc(100vw-2rem)]">
                            <TargetFieldControl
                                compact
                                context={context}
                                target={target}
                                field={field}
                                fieldId={fieldId}
                                value={value}
                                disabled={disabled}
                                onChange={next =>
                                    onTargetChange(updateTargetField(target, field.path, next))
                                }
                                error={invalid ? m.channel_option_invalid() : undefined}
                            />
                        </PopoverContent>
                    </Popover>
                )
            })}
        </div>
    )
}

function unset(value: unknown): boolean {
    return value === undefined || value === null || value === ''
}

function summarize(
    field: TargetEditorField,
    value: unknown,
    target: Readonly<Record<string, unknown>>
): string {
    if (unset(value)) {
        // A choice falls back to the account or platform default; an absent text is just absent.
        const choice =
            ['enum', 'boolean', 'number'].includes(field.kind) ||
            field.semantic === 'language' ||
            field.path.endsWith('/language')
        return choice ? m.channel_option_default() : m.channel_option_none()
    }
    const extension = providerField(field.kind)
    if (extension) return shorten(extension.summarize(value, target).split('\n')[0] ?? '')
    if (field.kind === 'boolean') return value ? m.editor_target_yes() : m.editor_target_no()
    if (field.kind === 'enum') return optionLabel(field, value as TargetEditorPrimitive)
    if (Array.isArray(value)) return shorten(value.map(String).join(', '))
    return shorten(String(value))
}

function shorten(text: string): string {
    return text.length > SUMMARY_LENGTH ? `${text.slice(0, SUMMARY_LENGTH - 1)}…` : text
}

/**
 * What follows the first message inside the writing card: the thread's replies, then the
 * channel's options. Nothing renders for a channel that has neither.
 */
export function ChannelContinuation({
    profile,
    target,
    validationIssues,
    publicationId,
    disabled,
    onTargetChange,
    context,
    quoteUnavailable,
    threadSplit,
}: {
    readonly context?: ProviderFieldContext
    /** The post a split belongs to; without it no split is offered. */
    readonly threadSplit?: ThreadSplitPost & {
        readonly openRequested?: boolean
        readonly onOpenRequestHandled?: () => void
    }
    readonly profile: unknown
    readonly target: Readonly<Record<string, unknown>>
    readonly validationIssues: readonly Record<string, unknown>[]
    readonly publicationId: string
    readonly disabled: boolean
    readonly quoteUnavailable?: string
    readonly onTargetChange: (target: Record<string, unknown>) => void
}) {
    const { locale } = useLanguage()
    const fields = getTargetEditorFields(profile, locale, target)
    const thread = fields.find(
        field => field.kind.startsWith('provider:') && field.kind.endsWith(':thread')
    )
    const primaryText = fields.find(field => field.semantic === 'primary_text')
    const options = fields.filter(isChannelOption)
    if (!thread && options.length === 0) return null
    const aiLabel = options.find(field => isAiLabelPath(field.path))
    const threadError = thread
        ? validationIssues.some(issue => validationField(fields, issue) === thread)
        : false
    return (
        <div className="space-y-2 px-4 pb-3 pt-1" data-channel-continuation>
            {thread && primaryText && context && threadSplit ? (
                <ThreadSplitSuggestion
                    projectId={context.projectId}
                    publicationId={publicationId}
                    post={threadSplit}
                    openRequested={threadSplit.openRequested}
                    onOpenRequestHandled={threadSplit.onOpenRequestHandled}
                    target={target}
                    textPath={primaryText.path}
                    threadPath={thread.path}
                    disabled={disabled}
                    onTargetChange={onTargetChange}
                />
            ) : null}
            {thread && primaryText ? (
                <ThreadOverflowSplit
                    target={target}
                    textPath={primaryText.path}
                    threadPath={thread.path}
                    threadKind={thread.kind}
                    disabled={disabled}
                    onTargetChange={onTargetChange}
                />
            ) : null}
            {thread ? (
                // The project goes with the field: each message attaches its own media, and the
                // picker needs the project those attachments belong to.
                <TargetFieldControl
                    context={context && { ...context, mediaLimit: mediaLimitOf(profile) }}
                    field={thread}
                    fieldId={`thread-${publicationId}`}
                    value={readTargetField(target, thread.path)}
                    disabled={disabled}
                    onChange={next => onTargetChange(updateTargetField(target, thread.path, next))}
                    error={threadError ? m.editor_target_validation_issue() : undefined}
                />
            ) : null}
            {options.length > 0 ? (
                <div className="border-t border-border/70 pt-3">
                    <ChannelOptions
                        fields={options}
                        allFields={fields}
                        target={target}
                        validationIssues={validationIssues}
                        publicationId={publicationId}
                        disabled={disabled}
                        context={context}
                        quoteUnavailable={quoteUnavailable}
                        onTargetChange={onTargetChange}
                    />
                    {aiLabel && context ? (
                        <AiLabelReminder
                            projectId={context.projectId}
                            field={aiLabel}
                            target={target}
                        />
                    ) : null}
                </div>
            ) : null}
        </div>
    )
}

/** Says that generated media are attached; only the author turns the network's label on. */
function AiLabelReminder({
    projectId,
    field,
    target,
}: {
    readonly projectId: string
    readonly field: TargetEditorField
    readonly target: Readonly<Record<string, unknown>>
}) {
    const value = readTargetField(target, field.path)
    const attached = [
        ...(Array.isArray(target.media) ? (target.media as unknown[]) : []),
        ...(readThreadContinuations(target) ?? []).flatMap(message => message.media),
    ].flatMap(item => {
        const assetId = (item as { assetId?: unknown } | null)?.assetId
        return typeof assetId === 'string' ? [assetId] : []
    })
    const media = useMediaReferences(projectId, attached, typeof value !== 'boolean')
    if (
        !remindsOfAiLabel(
            field.path,
            value,
            media.map(({ asset }) => asset)
        )
    )
        return null
    return (
        <p role="status" className="mt-2 text-xs text-muted-foreground">
            {m.channel_option_ai_media_hint({ label: field.label })}
        </p>
    )
}
