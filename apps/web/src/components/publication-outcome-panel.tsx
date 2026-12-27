import { Alert, AlertDescription, AlertTitle } from '@postdot/ui/components/alert'
import { Button } from '@postdot/ui/components/button'
import { Field, FieldError, FieldLabel } from '@postdot/ui/components/field'
import { Input } from '@postdot/ui/components/input'
import { useState } from 'react'

import { formatApiError, type Publication } from '@/lib/api'
import { useLanguage } from '@/lib/i18n'
import { formatMessageNumber } from '@/lib/message-number'
import { publishedLinkDecision } from '@/lib/published-link'
import * as m from '@/paraglide/messages.js'

export interface PublicationOutcomeResolutionInput {
    readonly threadMessagePosition?: number
    readonly externalCid?: string
    readonly resolution: 'published' | 'failed'
    readonly externalId?: string
    readonly externalUrl?: string
    readonly errorMessage?: string
}

export type PublicationOutcomeSubmission =
    | { readonly input: PublicationOutcomeResolutionInput }
    | {
          readonly field: 'externalId' | 'externalUrl'
          readonly kind: 'refuse'
          readonly sentence: string
      }

/**
 * What answering the panel sends, or the sentence the field that stopped it shows (GH #471).
 *
 * The identifier says which platform post this is, and the link is stored and drawn as a
 * link, so both are checked here — beside their own field — before anything is recorded.
 */
export function publicationOutcomeSubmission({
    externalCid,
    externalId,
    externalUrl,
    resolution,
    threadMessage,
}: {
    readonly externalCid: string
    readonly externalId: string
    readonly externalUrl: string
    readonly resolution: PublicationOutcomeResolutionInput['resolution']
    readonly threadMessage?: { readonly position: number }
}): PublicationOutcomeSubmission {
    const trimmedExternalId = externalId.trim()
    if (resolution === 'published' && trimmedExternalId.length === 0) {
        return {
            field: 'externalId',
            kind: 'refuse',
            sentence: m.publication_outcome_external_id_required(),
        }
    }
    const link = publishedLinkDecision(externalUrl)
    if (resolution === 'published' && link.kind === 'refuse') {
        return { field: 'externalUrl', kind: 'refuse', sentence: link.sentence }
    }
    return {
        input: {
            resolution,
            ...(threadMessage
                ? {
                      threadMessagePosition: threadMessage.position,
                      externalCid: externalCid.trim() || undefined,
                  }
                : {}),
            ...(resolution === 'published' && link.kind === 'record'
                ? {
                      externalId: trimmedExternalId,
                      ...(link.externalUrl === undefined ? {} : { externalUrl: link.externalUrl }),
                  }
                : {}),
            ...(resolution === 'failed'
                ? // The person checked and recorded a failure: the ambiguous provider message no longer
                  // describes the state, and stays in the activity history.
                  { errorMessage: m.publication_outcome_marked_failed() }
                : {}),
        },
    }
}

interface PublicationOutcomePanelProps {
    readonly threadMessage?: { readonly position: number; readonly needsCid: boolean }
    readonly publication: Publication
    readonly onResolve: (input: PublicationOutcomeResolutionInput) => Promise<void>
}

export function PublicationOutcomePanel({
    publication,
    onResolve,
    threadMessage,
}: PublicationOutcomePanelProps) {
    useLanguage()
    const [externalId, setExternalId] = useState('')
    const [externalUrl, setExternalUrl] = useState('')
    const [externalCid, setExternalCid] = useState('')
    const [pending, setPending] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const [idError, setIdError] = useState<string | null>(null)
    const [linkError, setLinkError] = useState<string | null>(null)

    if (publication.state !== 'ambiguous') return null

    async function resolve(resolution: PublicationOutcomeResolutionInput['resolution']) {
        const submission = publicationOutcomeSubmission({
            externalCid,
            externalId,
            externalUrl,
            resolution,
            threadMessage,
        })
        if ('kind' in submission) {
            setIdError(submission.field === 'externalId' ? submission.sentence : null)
            setLinkError(submission.field === 'externalUrl' ? submission.sentence : null)
            return
        }
        setIdError(null)
        setLinkError(null)
        setPending(true)
        setError(null)
        try {
            await onResolve(submission.input)
        } catch (caughtError) {
            setError(formatApiError(caughtError))
            setPending(false)
        }
    }

    return (
        <Alert className="mt-5 border-state-attention/40 bg-state-attention/10">
            <AlertTitle>{m.publication_outcome_title()}</AlertTitle>
            <AlertDescription>
                <p>
                    {threadMessage
                        ? m.thread_review_help({
                              number: formatMessageNumber(threadMessage.position + 1),
                          })
                        : m.publication_outcome_ambiguous_description()}
                </p>
                {publication.errorMessage ? (
                    <p className="mt-2 text-xs text-muted-foreground">{publication.errorMessage}</p>
                ) : null}
            </AlertDescription>
            <div className="mt-4 space-y-3">
                <Field className="max-w-xl gap-1.5" data-invalid={idError !== null}>
                    <FieldLabel htmlFor="publication-outcome-external-id">
                        {m.publication_outcome_external_id_label()}
                    </FieldLabel>
                    <Input
                        id="publication-outcome-external-id"
                        aria-describedby={
                            idError === null ? undefined : 'publication-outcome-external-id-error'
                        }
                        aria-invalid={idError !== null}
                        value={externalId}
                        onChange={event => {
                            setExternalId(event.target.value)
                            // The sentence clears with the value it blames.
                            setIdError(null)
                        }}
                        placeholder={m.publication_outcome_external_id_placeholder()}
                        disabled={pending}
                    />
                    {idError === null ? null : (
                        <FieldError id="publication-outcome-external-id-error">
                            {idError}
                        </FieldError>
                    )}
                </Field>
                <Field className="max-w-xl gap-1.5" data-invalid={linkError !== null}>
                    <FieldLabel htmlFor="publication-outcome-url">
                        {m.publication_outcome_external_url_label()}
                    </FieldLabel>
                    <Input
                        id="publication-outcome-url"
                        type="url"
                        inputMode="url"
                        aria-describedby={
                            linkError === null ? undefined : 'publication-outcome-url-error'
                        }
                        aria-invalid={linkError !== null}
                        value={externalUrl}
                        onChange={event => {
                            setExternalUrl(event.target.value)
                            // The sentence clears with the value it blames.
                            setLinkError(null)
                        }}
                        placeholder={m.publication_outcome_external_url_placeholder()}
                        disabled={pending}
                    />
                    {linkError === null ? null : (
                        <FieldError id="publication-outcome-url-error">{linkError}</FieldError>
                    )}
                </Field>
                {threadMessage?.needsCid ? (
                    <Field className="max-w-xl gap-1.5">
                        <FieldLabel htmlFor="thread-outcome-cid">{m.thread_cid()}</FieldLabel>
                        <Input
                            id="thread-outcome-cid"
                            value={externalCid}
                            onChange={event => setExternalCid(event.target.value)}
                            disabled={pending}
                        />
                    </Field>
                ) : null}
                <div className="flex flex-wrap gap-2">
                    <Button disabled={pending} onClick={() => void resolve('published')}>
                        {pending
                            ? m.publication_outcome_saving()
                            : threadMessage
                              ? m.thread_confirm_sent()
                              : m.publication_outcome_mark_published()}
                    </Button>
                    <Button
                        variant="destructive"
                        disabled={pending}
                        onClick={() => void resolve('failed')}>
                        {pending
                            ? m.publication_outcome_saving()
                            : threadMessage
                              ? m.thread_confirm_not_sent()
                              : m.publication_outcome_mark_failed()}
                    </Button>
                </div>
                {error ? <p className="text-sm text-destructive-foreground">{error}</p> : null}
            </div>
        </Alert>
    )
}
