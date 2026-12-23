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
import { publishedLinkDecision } from '@/lib/published-link'
import * as m from '@/paraglide/messages.js'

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
    // The surface's error may come from another action, made before this dialog opened.
    const [attempted, setAttempted] = useState(false)

    function close() {
        setExternalUrl('')
        setLinkError(null)
        setAttempted(false)
        onOpenChange(false)
    }

    async function confirm() {
        const decision = publishedLinkDecision(externalUrl)
        if (decision.kind === 'refuse') {
            setLinkError(decision.sentence)
            return
        }
        setLinkError(null)
        setAttempted(true)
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

    const alertText = attempted ? (error ?? thrownError) : null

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
