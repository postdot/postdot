import { Button } from '@postdot/ui/components/button'
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from '@postdot/ui/components/dialog'
import { Field, FieldLabel } from '@postdot/ui/components/field'
import { Input } from '@postdot/ui/components/input'
import { CheckIcon } from '@solar-icons/react/linear/check'
import { useState } from 'react'

import { formatApiError, type PublicationSummary } from '@/lib/api'
import { formatProjectDateTime } from '@/lib/date-time'
import { useLanguage } from '@/lib/i18n'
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

    async function confirm() {
        setPending(true)
        setThrownError(null)
        try {
            const url = externalUrl.trim()
            if (await onConfirm(url.length > 0 ? url : undefined)) {
                setExternalUrl('')
                onOpenChange(false)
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
                if (!nextOpen) setExternalUrl('')
                onOpenChange(nextOpen)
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
                <Field>
                    <FieldLabel htmlFor="manual-publish-url">
                        {m.publication_outcome_external_url_label()}
                    </FieldLabel>
                    <Input
                        id="manual-publish-url"
                        type="url"
                        inputMode="url"
                        autoComplete="off"
                        placeholder={m.publication_outcome_external_url_placeholder()}
                        value={externalUrl}
                        onChange={event => setExternalUrl(event.target.value)}
                        disabled={pending}
                    />
                </Field>
                {alertText !== null && alertText !== undefined ? (
                    <p role="alert" className="text-sm text-state-failed">
                        {alertText}
                    </p>
                ) : null}
                <DialogFooter>
                    <Button
                        type="button"
                        variant="ghost"
                        disabled={pending}
                        onClick={() => onOpenChange(false)}>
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
