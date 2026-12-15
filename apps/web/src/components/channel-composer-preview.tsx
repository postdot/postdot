import { Disclosure } from '@postdot/ui/components/disclosure'
import { Tooltip, TooltipTrigger, TooltipContent } from '@postdot/ui/components/tooltip'
import { useId, useMemo, useState } from 'react'

import { MediaAttachmentPicker } from '@/components/media-attachment-picker'
import { TargetFieldControl } from '@/components/publication-target-field-control'
import { PublicationTextCount } from '@/components/publication-text-count'
import { PublicationTextEditor } from '@/components/publication-text-editor'
import { countComposerText, getComposerTextFields } from '@/lib/composer-text-constraints'
import { useLanguage } from '@/lib/i18n'
import { getTargetEditorFields, readTargetField, updateTargetField } from '@/lib/target-editor'
import * as m from '@/paraglide/messages.js'

/** Local writing sample: the composer toolbar is shared; uploads stay disabled. */
export function ChannelComposerPreview({
    projectId,
    scopeId,
    profile,
    target,
    onChange,
    disabled,
}: {
    readonly projectId: string
    readonly scopeId: string
    readonly profile: unknown
    readonly target: Record<string, unknown>
    readonly onChange: (target: Record<string, unknown>) => void
    readonly disabled: boolean
}) {
    const { locale } = useLanguage()
    const id = useId()
    const [toolbar, setToolbar] = useState<HTMLDivElement | null>(null)
    const fields = useMemo(
        () => getTargetEditorFields(profile, locale, target),
        [profile, locale, target]
    )
    const body = fields.find(field => field.semantic === 'primary_text' && field.kind === 'text')
    const media = fields.find(field => field.kind === 'media')
    const text = body ? readTargetField(target, body.path) : ''
    const value = typeof text === 'string' ? text : ''
    const constraint = useMemo(() => getComposerTextFields(profile, target).body, [profile, target])
    const count = constraint ? countComposerText(value, constraint) : null
    const extraFields = fields.filter(field => field !== body && field !== media)
    return (
        <div className="min-w-0 rounded-lg border border-border bg-surface-raised">
            {extraFields.length > 0 ? (
                <div className="grid gap-4 px-4 pt-4">
                    {extraFields.map((field, index) => {
                        const control = (
                            <TargetFieldControl
                                field={field}
                                fieldId={`${id}-${index}`}
                                value={readTargetField(target, field.path)}
                                disabled={disabled}
                                compact
                                question={value}
                                onChange={next =>
                                    onChange(updateTargetField(target, field.path, next))
                                }
                            />
                        )
                        return field.semantic === 'language' ? (
                            <Disclosure
                                key={field.bindingId}
                                summary={<>{m.builder_content_language()}</>}
                                summaryClassName="cursor-pointer text-xs text-muted-foreground">
                                <div className="mt-3">{control}</div>
                            </Disclosure>
                        ) : (
                            <div key={field.bindingId}>{control}</div>
                        )
                    })}
                </div>
            ) : null}
            {body ? (
                <PublicationTextEditor
                    appearance="composer"
                    id={`${id}-body`}
                    aria-label={m.publication_new_channel_copy()}
                    aria-describedby={count ? `${id}-count` : undefined}
                    aria-invalid={count?.invalid || undefined}
                    onToolbarMount={setToolbar}
                    value={value}
                    onValueChange={next => onChange(updateTargetField(target, body.path, next))}
                    disabled={disabled}
                    placeholder={m.publication_new_source_placeholder()}
                    rows={9}
                />
            ) : null}
            {count && constraint ? (
                <PublicationTextCount id={`${id}-count`} result={count} constraint={constraint} />
            ) : null}
            {media ? (
                <Tooltip>
                    <TooltipTrigger
                        render={
                            <div>
                                <MediaAttachmentPicker
                                    variant="publication-new-inline"
                                    triggerContainer={toolbar}
                                    scopeId={scopeId}
                                    projectId={projectId}
                                    value={[]}
                                    disabled
                                    onChange={() => {}}
                                />
                            </div>
                        }
                    />
                    <TooltipContent>{m.builder_preview_media_disabled()}</TooltipContent>
                </Tooltip>
            ) : null}
        </div>
    )
}
