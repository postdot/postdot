import { Button } from '@postdot/ui/components/button'
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from '@postdot/ui/components/dialog'
import { Field, FieldError, FieldLabel } from '@postdot/ui/components/field'
import { Input } from '@postdot/ui/components/input'
import { CheckIcon } from '@solar-icons/react/linear/check'
import { useState } from 'react'

import { formatApiError, type PublicationSummary } from '@/lib/api'
import { formatProjectDateTime } from '@/lib/date-time'
import { useLanguage } from '@/lib/i18n'
import * as m from '@/paraglide/messages.js'

/**
 * What confirming does with the link a person typed (QA1A-22).
 *
 * The field carries `type="url"` but never sits in a submitting form, so the browser's own
 * check never ran and "not-a-url" was stored as the published link. Studio answers with the
 * sentence the field has to show, or with the link to record.
 */
export type PublishedLinkDecision =
    | { readonly externalUrl: string | undefined; readonly kind: 'record' }
    | { readonly kind: 'refuse'; readonly sentence: string }

export function publishedLinkDecision(typed: string): PublishedLinkDecision {
    const value = typed.trim()
    if (value.length === 0) return { externalUrl: undefined, kind: 'record' }
    try {
        const url = new URL(value)
        if (url.protocol === 'http:' || url.protocol === 'https:') {
            return { externalUrl: url.toString(), kind: 'record' }
        }
    } catch {
        // Not a web address at all: refused below, with a sentence that says what to type.
    }
    return { kind: 'refuse', sentence: m.publication_outcome_external_url_invalid() }
}

/**
 * One confirmation for recording a future-scheduled manual publication as published
 * early (PUB-22): it names the scheduled time and offers the published link. Due work
 * never sees it; it publishes in one click from wherever it waits.
 */
export function ManualPublishConfirmDialog({
    error,
    onConfirm,
    onOpenChange,
    open,
    publication,
    timeZone,
}: {
    /** The invoking surface's action error; shown inside the dialog so a refusal is
     *  never invisible behind it. */
    readonly error?: string | null
    readonly onConfirm: (externalUrl?: string) => Promise<boolean>
    readonly onOpenChange: (open: boolean) => void
    readonly open: boolean
    readonly publication: Pick<PublicationSummary, 'scheduledAt'>
    readonly timeZone: string
}) {
    const { locale } = useLanguage()
    const [externalUrl, setExternalUrl] = useState('')
    const [pending, setPending] = useState(false)
    const [thrownError, setThrownError] = useState<string | null>(null)
    const [linkError, setLinkError] = useState<string | null>(null)

    function close() {
        setExternalUrl('')
        setLinkError(null)
        onOpenChange(false)
    }

    async function confirm() {
        const decision = publishedLinkDecision(externalUrl)
        if (decision.kind === 'refuse') {
            setLinkError(decision.sentence)
            return
        }
        setLinkError(null)
        setPending(true)
        setThrownError(null)
        try {
            if (await onConfirm(decision.externalUrl)) {
                close()
            }
        } catch (caughtError) {
            setThrownError(formatApiError(caughtError))
        } finally {
            setPending(false)
        }
    }

    const alertText = error ?? thrownError

    return (
        <Dialog
            open={open}
            onOpenChange={nextOpen => {
                if (nextOpen) onOpenChange(true)
                else close()
            }}>
            <DialogContent>
                <DialogHeader>
                    <DialogTitle>{m.publication_record_published()}</DialogTitle>
                    <DialogDescription>
                        {publication.scheduledAt === null
                            ? null
                            : m.publication_manual_publish_future_description({
                                  date: formatProjectDateTime(
                                      publication.scheduledAt,
                                      timeZone,
                                      locale
                                  ),
                              })}
                    </DialogDescription>
                </DialogHeader>
                <Field data-invalid={linkError !== null}>
                    <FieldLabel htmlFor="manual-publish-url">
                        {m.publication_outcome_external_url_label()}
                    </FieldLabel>
                    <Input
                        id="manual-publish-url"
                        type="url"
                        inputMode="url"
                        autoComplete="off"
                        aria-describedby={
                            linkError === null ? undefined : 'manual-publish-url-error'
                        }
                        aria-invalid={linkError !== null}
                        placeholder={m.publication_outcome_external_url_placeholder()}
                        value={externalUrl}
                        onChange={event => {
                            setExternalUrl(event.target.value)
                            // The sentence clears with the value it blames.
                            setLinkError(null)
                        }}
                        disabled={pending}
                    />
                    {linkError === null ? null : (
                        <FieldError id="manual-publish-url-error">{linkError}</FieldError>
                    )}
                </Field>
                {alertText !== null && alertText !== undefined ? (
                    <p role="alert" className="text-sm text-state-failed">
                        {alertText}
                    </p>
                ) : null}
                <DialogFooter>
                    <Button type="button" variant="ghost" disabled={pending} onClick={close}>
                        {m.common_cancel()}
                    </Button>
                    <Button type="button" disabled={pending} onClick={() => void confirm()}>
                        <CheckIcon aria-hidden="true" />
                        {m.publication_record_published()}
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    )
}
