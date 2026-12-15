import { Alert, AlertDescription, AlertTitle } from '@postdot/ui/components/alert'
import { Disclosure } from '@postdot/ui/components/disclosure'
import { AltArrowDownIcon } from '@solar-icons/react/linear/alt-arrow-down'

import { isChannelOption } from '@/components/post-composer/channel-options'
import { PublicationTargetEditor } from '@/components/publication-target-editor'
import { TargetFieldControl } from '@/components/publication-target-field-control'
import { StatusText } from '@/components/status-text'
import type { PublicationEditorState } from '@/lib/api'
import { useLanguage } from '@/lib/i18n'
import { getTargetEditorFields, readTargetField, updateTargetField } from '@/lib/target-editor'
import { validationField } from '@/lib/target-validation'
import * as m from '@/paraglide/messages.js'
import { providerField } from '@/providers/registry'

type Profile = PublicationEditorState['profile']['profile']
type ReviewState = PublicationEditorState['draft']['reviewState']

interface PublicationEditorTargetSectionProps {
    readonly composer?: boolean
    readonly projectId: string
    readonly publicationId: string
    readonly configuredEditor?: boolean
    readonly profile: Profile
    readonly reviewState: ReviewState
    readonly validationIssues: readonly Record<string, unknown>[]
    readonly target: Record<string, unknown> | null
    readonly disabled: boolean
    readonly readOnly?: boolean
    readonly open?: boolean
    readonly onOpenChange?: (open: boolean) => void
    readonly onTargetChange: (target: Record<string, unknown>) => void
    readonly targetError: string | null
    readonly issueCode: (issue: Record<string, unknown>) => string
    readonly issueMessage: (issue: Record<string, unknown>) => string
    /** The disclosure's name; defaults to the generic channel customization label. */
    readonly summaryTitle?: string
    /** One line under the name saying whether this channel follows the post. */
    readonly summaryDescription?: string
}

export function PublicationEditorTargetSection({
    composer = false,
    projectId,
    publicationId,
    configuredEditor = true,
    profile,
    reviewState,
    validationIssues,
    target,
    disabled,
    readOnly = false,
    open,
    onOpenChange,
    onTargetChange,
    targetError,
    issueCode,
    issueMessage,
    summaryTitle,
    summaryDescription,
}: PublicationEditorTargetSectionProps) {
    const { locale } = useLanguage()
    const fields = getTargetEditorFields(profile, locale, target)
    const threadField = fields.find(
        field => !composer && field.path === '/thread' && field.kind.startsWith('provider:')
    )
    const inlinePaths =
        threadField && target && Array.isArray(target.thread) && target.thread.length
            ? (providerField(threadField.kind)?.inlineFields ?? [])
            : []
    const inlineFields = fields.filter(field => inlinePaths.includes(field.path))
    const hasUnmappedIssues = validationIssues.some(
        issue => validationField(fields, issue) === undefined
    )
    // The composer writes the text, title, media, thread and options in its card; only what
    // is left (advanced or read-only fields) folds away here.
    const composerOmitted = composer
        ? fields
              .filter(
                  field =>
                      ['primary_text', 'headline', 'ordered_media'].includes(field.semantic) ||
                      isChannelOption(field) ||
                      field.kind.endsWith(':thread')
              )
              .map(field => field.path)
        : []
    const diagnostics = (
        <>
            {targetError ? (
                <Alert
                    variant="destructive"
                    className="mt-4 rounded-lg border border-border bg-surface-raised">
                    <AlertTitle>{m.editor_target_invalid_json()}</AlertTitle>
                    <AlertDescription>{targetError}</AlertDescription>
                </Alert>
            ) : null}
            {hasUnmappedIssues ? (
                <p className="mt-3 text-sm text-state-attention" role="status">
                    {m.editor_target_validation_issues()}
                </p>
            ) : null}
            {validationIssues.length > 0 ? (
                <Disclosure
                    className="mt-4 text-sm"
                    data-validation-diagnostics="true"
                    summary={<>{m.editor_validation_diagnostics()}</>}
                    summaryClassName="cursor-pointer py-2 text-muted-foreground">
                    <div>
                        <ul className="mt-1 space-y-1">
                            {validationIssues.map((issue, index) => (
                                <li key={`${issueCode(issue)}-${index}`}>{issueMessage(issue)}</li>
                            ))}
                        </ul>
                    </div>
                </Disclosure>
            ) : null}
        </>
    )
    if (composer && fields.every(field => composerOmitted.includes(field.path))) {
        return targetError || validationIssues.length > 0 ? (
            <section className="min-w-0">{diagnostics}</section>
        ) : null
    }
    return (
        <section className="min-w-0 space-y-5">
            {threadField && target ? (
                <TargetFieldControl
                    field={threadField}
                    fieldId={`thread-${publicationId}`}
                    value={readTargetField(target, threadField.path)}
                    disabled={disabled || readOnly}
                    onChange={value =>
                        onTargetChange(updateTargetField(target, threadField.path, value))
                    }
                    error={
                        validationIssues
                            .filter(issue => validationField(fields, issue) === threadField)
                            .map(issueMessage)
                            .join(' ') || undefined
                    }
                />
            ) : null}
            {target
                ? inlineFields.map(field => (
                      <TargetFieldControl
                          key={field.path}
                          field={field}
                          fieldId={`thread-option-${publicationId}-${field.bindingId}`}
                          value={readTargetField(target, field.path)}
                          disabled={disabled || readOnly}
                          onChange={value =>
                              onTargetChange(updateTargetField(target, field.path, value))
                          }
                          error={
                              validationIssues
                                  .filter(issue => validationField(fields, issue) === field)
                                  .map(issueMessage)
                                  .join(' ') || undefined
                          }
                      />
                  ))
                : null}
            <Disclosure
                data-publication-customization="true"
                className="group rounded-lg border border-border bg-surface-raised px-3"
                open={open}
                onToggle={event => onOpenChange?.(event.currentTarget.open)}
                summary={
                    <>
                        <span className="min-w-0">
                            <span className="block font-medium">
                                {summaryTitle ?? m.editor_channel_details()}
                            </span>
                            {summaryDescription ? (
                                <span
                                    className="mt-0.5 block text-xs text-muted-foreground"
                                    data-channel-version-mode="true">
                                    {summaryDescription}
                                </span>
                            ) : null}
                        </span>
                        <span className="flex shrink-0 items-center gap-3">
                            {reviewState !== 'compatible' ||
                            validationIssues.length > 0 ||
                            targetError !== null ? (
                                <StatusText tone="attention">
                                    {m.editor_target_review_required()}
                                </StatusText>
                            ) : null}
                            <AltArrowDownIcon
                                aria-hidden="true"
                                className="size-4 text-muted-foreground transition-transform duration-200 group-open:rotate-180 motion-reduce:transition-none"
                            />
                        </span>
                    </>
                }
                summaryClassName="flex min-h-14 cursor-pointer list-none items-center justify-between gap-3 py-3 text-sm [&::-webkit-details-marker]:hidden">
                <div className="pb-4 pt-1">
                    <PublicationTargetEditor
                        omitPaths={
                            composer
                                ? composerOmitted
                                : threadField
                                  ? [threadField.path, ...inlinePaths]
                                  : undefined
                        }
                        validationIssues={validationIssues}
                        projectId={projectId}
                        mediaScopeId={`publication:${publicationId}`}
                        configuredEditor={configuredEditor}
                        profile={profile}
                        target={target}
                        onTargetChange={onTargetChange}
                        disabled={disabled}
                        readOnly={readOnly}
                        compact
                    />
                    {diagnostics}
                </div>
            </Disclosure>
        </section>
    )
}
