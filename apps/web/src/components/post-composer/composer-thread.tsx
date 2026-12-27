import { mediaLimitOf } from '@postdot/core'
import { Button } from '@postdot/ui/components/button'
import { AddIcon } from '@solar-icons/react/linear/add'

import { useLanguage } from '@/lib/i18n'
import { getTargetEditorFields, readTargetField, updateTargetField } from '@/lib/target-editor'
import * as m from '@/paraglide/messages.js'

import { TargetFieldControl } from '../publication-target-field-control'
import { ThreadOverflowSplit } from './thread-overflow-split'

/**
 * Writing a thread while the post is being written (QA N2, ADR-103 §5).
 *
 * A channel that publishes threads offers the split here, under the text, exactly as it does on
 * a saved post: the same channel counting decides when the text no longer fits one message and
 * where it may be cut, so the offer never appears as a guess. The replies the split writes are
 * the person's own messages, so they are edited in place and kept with the draft.
 */
export function ComposerThreadContinuation({
    channelId,
    disabled,
    document,
    onChange,
    profile,
    projectId,
}: {
    readonly channelId: string
    readonly disabled: boolean
    readonly document: Readonly<Record<string, unknown>>
    readonly onChange: (document: Record<string, unknown>) => void
    readonly profile: unknown
    readonly projectId: string
}) {
    const { locale } = useLanguage()
    if (channelId === '') return null
    const fields = getTargetEditorFields(profile, locale, document)
    const thread = fields.find(
        field => field.kind.startsWith('provider:') && field.kind.endsWith(':thread')
    )
    const primaryText = fields.find(field => field.semantic === 'primary_text')
    if (!thread || !primaryText) return null
    const messages = readTargetField(document, thread.path)
    const text = readTargetField(document, primaryText.path)
    const hasText = typeof text === 'string' && text.trim() !== ''
    return (
        <div className="space-y-2 px-4 pb-3 pt-1" data-composer-thread="true">
            <ThreadOverflowSplit
                target={document}
                textPath={primaryText.path}
                threadPath={thread.path}
                threadKind={thread.kind}
                disabled={disabled}
                onTargetChange={onChange}
            />
            {Array.isArray(messages) && messages.length > 0 ? (
                <TargetFieldControl
                    context={{ projectId, channelId, mediaLimit: mediaLimitOf(profile) }}
                    field={thread}
                    fieldId={`composer-thread-${channelId}`}
                    value={messages}
                    disabled={disabled}
                    onChange={value => onChange(updateTargetField(document, thread.path, value))}
                />
            ) : hasText ? (
                // The first reply is one press away; the split above stays for a text that
                // no longer fits one message.
                <Button
                    className="-ms-2 text-muted-foreground"
                    disabled={disabled}
                    onClick={() =>
                        onChange(updateTargetField(document, thread.path, [{ text: '' }]))
                    }
                    size="sm"
                    type="button"
                    variant="ghost">
                    <AddIcon aria-hidden="true" />
                    {m.thread_add()}
                </Button>
            ) : null}
        </div>
    )
}
