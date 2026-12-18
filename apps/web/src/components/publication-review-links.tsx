import { Button } from '@postdot/ui/components/button'
import {
    Dialog,
    DialogContent,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from '@postdot/ui/components/dialog'
import { Field, FieldLabel } from '@postdot/ui/components/field'
import { Input } from '@postdot/ui/components/input'
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from '@postdot/ui/components/select'
import { ShareIcon } from '@solar-icons/react/linear/share'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'

import { api } from '@/lib/api'
import { formatProjectDateTime } from '@/lib/date-time'
import { useLanguage } from '@/lib/i18n'
import { projectQueryKeys } from '@/lib/project-realtime'
import * as m from '@/paraglide/messages.js'

/**
 * One quiet action on a waiting request: share it with somebody who has no account.
 *
 * The dialog creates the link, shows it once so it can be copied, and lists every
 * link already shared for this post with its reviewer, expiry and state. Keeping
 * the list here means an editor never leaves the surface that decides the post.
 */

type ExpiryDays = '1' | '7' | '30'

type ReviewLink = Awaited<ReturnType<typeof api.listPublicationReviewLinks>>['links'][number]

export function PublicationReviewLinkAction({
    projectId,
    publicationId,
    requestId,
    timeZone,
}: {
    readonly projectId: string
    readonly publicationId: string
    readonly requestId: string
    readonly timeZone: string
}) {
    const [open, setOpen] = useState(false)
    return (
        <>
            <Button
                className="text-muted-foreground hover:text-foreground"
                onClick={() => setOpen(true)}
                size="sm"
                type="button"
                variant="ghost">
                <ShareIcon aria-hidden="true" className="size-3.5" />
                {m.approval_share_for_review()}
            </Button>
            <Dialog onOpenChange={setOpen} open={open}>
                <DialogContent>
                    <DialogHeader>
                        <DialogTitle>{m.review_links_title()}</DialogTitle>
                    </DialogHeader>
                    {open ? (
                        <ReviewLinkForm
                            projectId={projectId}
                            publicationId={publicationId}
                            requestId={requestId}
                            timeZone={timeZone}
                        />
                    ) : null}
                </DialogContent>
            </Dialog>
        </>
    )
}

function stateLabel(link: ReviewLink): string {
    switch (link.state) {
        case 'active':
            return m.review_links_state_active()
        case 'decided':
            return m.review_links_state_decided()
        case 'revoked':
            return m.review_links_state_revoked()
        case 'expired':
            return m.review_links_state_expired()
    }
}

function expiryLabel(days: ExpiryDays): string {
    switch (days) {
        case '1':
            return m.review_links_one_day()
        case '7':
            return m.review_links_one_week()
        case '30':
            return m.review_links_one_month()
    }
}

function ReviewLinkForm({
    projectId,
    publicationId,
    requestId,
    timeZone,
}: {
    readonly projectId: string
    readonly publicationId: string
    readonly requestId: string
    readonly timeZone: string
}) {
    const queryClient = useQueryClient()
    const { locale } = useLanguage()
    const [reviewerName, setReviewerName] = useState('')
    const [reviewerEmail, setReviewerEmail] = useState('')
    const [expiry, setExpiry] = useState<ExpiryDays>('7')
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const [createdPath, setCreatedPath] = useState<string | null>(null)
    const [copied, setCopied] = useState(false)
    const linksQuery = useQuery({
        queryKey: projectQueryKeys.publicationReviewLinks(projectId, publicationId),
        queryFn: () => api.listPublicationReviewLinks(projectId, publicationId),
        staleTime: 15_000,
    })
    const links = linksQuery.data?.links ?? []
    const shareUrl = createdPath === null ? null : `${window.location.origin}${createdPath}`

    async function create() {
        const name = reviewerName.trim()
        if (name === '') {
            setError(m.review_links_name_required())
            return
        }
        setBusy(true)
        setError(null)
        try {
            const created = await api.createPublicationReviewLink(projectId, publicationId, {
                requestId,
                reviewerName: name,
                ...(reviewerEmail.trim() === '' ? {} : { reviewerEmail: reviewerEmail.trim() }),
                expiresInDays: Number(expiry) as 1 | 7 | 30,
            })
            setCreatedPath(created.path)
            setCopied(false)
            setReviewerName('')
            setReviewerEmail('')
            await queryClient.invalidateQueries({
                queryKey: projectQueryKeys.publicationReviewLinks(projectId, publicationId),
            })
        } catch {
            setError(m.review_links_failed())
        } finally {
            setBusy(false)
        }
    }

    async function revoke(reviewLinkId: string) {
        setBusy(true)
        setError(null)
        try {
            await api.revokePublicationReviewLink(projectId, publicationId, reviewLinkId)
            await queryClient.invalidateQueries({
                queryKey: projectQueryKeys.publicationReviewLinks(projectId, publicationId),
            })
        } catch {
            setError(m.review_links_failed())
        } finally {
            setBusy(false)
        }
    }

    async function copy() {
        if (shareUrl === null) return
        await navigator.clipboard.writeText(shareUrl).catch(() => undefined)
        setCopied(true)
    }

    return (
        <div className="space-y-4">
            <p className="text-sm text-muted-foreground">{m.review_links_intro()}</p>
            <Field className="gap-1.5">
                <FieldLabel htmlFor={`review-link-name-${requestId}`}>
                    {m.review_links_reviewer()}
                </FieldLabel>
                <Input
                    id={`review-link-name-${requestId}`}
                    onChange={event => {
                        setReviewerName(event.target.value)
                        setError(null)
                    }}
                    value={reviewerName}
                />
            </Field>
            <Field className="gap-1.5">
                <FieldLabel htmlFor={`review-link-email-${requestId}`}>
                    {m.review_links_email()}
                </FieldLabel>
                <Input
                    id={`review-link-email-${requestId}`}
                    onChange={event => setReviewerEmail(event.target.value)}
                    type="email"
                    value={reviewerEmail}
                />
            </Field>
            <Field className="gap-1.5">
                <FieldLabel htmlFor={`review-link-expiry-${requestId}`}>
                    {m.review_links_validity()}
                </FieldLabel>
                <Select onValueChange={value => setExpiry(value as ExpiryDays)} value={expiry}>
                    <SelectTrigger id={`review-link-expiry-${requestId}`}>
                        <SelectValue>{expiryLabel(expiry)}</SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                        <SelectItem value="1">{m.review_links_one_day()}</SelectItem>
                        <SelectItem value="7">{m.review_links_one_week()}</SelectItem>
                        <SelectItem value="30">{m.review_links_one_month()}</SelectItem>
                    </SelectContent>
                </Select>
            </Field>
            {shareUrl === null ? null : (
                <div className="space-y-1.5">
                    <Input
                        aria-label={m.review_links_link()}
                        onFocus={event => event.currentTarget.select()}
                        readOnly
                        value={shareUrl}
                    />
                    <Button onClick={() => void copy()} size="sm" type="button" variant="ghost">
                        {copied ? m.review_links_copied() : m.review_links_copy()}
                    </Button>
                </div>
            )}
            {error === null ? null : (
                <p className="text-xs text-destructive" role="alert">
                    {error}
                </p>
            )}
            {links.length === 0 ? null : (
                <ul className="divide-y divide-border rounded-lg border border-border">
                    {links.map(link => (
                        <li
                            className="flex flex-wrap items-center justify-between gap-2 px-3 py-2"
                            key={link.id}>
                            <span className="min-w-0 space-y-0.5">
                                <span className="block truncate text-sm font-medium">
                                    {link.reviewerName}
                                </span>
                                <span className="block text-xs text-muted-foreground">
                                    {stateLabel(link)}
                                    {link.state === 'active'
                                        ? ` · ${m.review_links_valid_until({
                                              date: formatProjectDateTime(
                                                  link.expiresAt,
                                                  timeZone,
                                                  locale
                                              ),
                                          })}`
                                        : null}
                                </span>
                            </span>
                            {link.state === 'active' ? (
                                <Button
                                    disabled={busy}
                                    onClick={() => void revoke(link.id)}
                                    size="sm"
                                    type="button"
                                    variant="ghost">
                                    {m.review_links_turn_off()}
                                </Button>
                            ) : null}
                        </li>
                    ))}
                </ul>
            )}
            <DialogFooter>
                <Button disabled={busy} onClick={() => void create()} type="button">
                    {m.review_links_create()}
                </Button>
            </DialogFooter>
        </div>
    )
}
