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
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'

import { ChannelAvatar } from '@/components/identity-visuals'
import { ListErrorNote } from '@/components/query-error-state'
import { api, type Channel } from '@/lib/api'
import { copyToClipboard } from '@/lib/clipboard'
import { formatProjectDateTime } from '@/lib/date-time'
import { useLanguage } from '@/lib/i18n'
import { projectQueryKeys } from '@/lib/project-realtime'
import * as m from '@/paraglide/messages.js'

/**
 * The dialog behind "Share for review", loaded the first time an editor opens it.
 *
 * Keeping it in its own module leaves the form controls and the select out of the
 * queue's first load, which is already close to its JavaScript budget.
 */

type ExpiryDays = '1' | '7' | '30'

type ReviewLink = Awaited<ReturnType<typeof api.listPublicationReviewLinks>>['links'][number]

/** The little of a channel the provider mark needs. */
export type ReviewLinkDestinationChannel = Pick<Channel, 'id' | 'name' | 'profileId' | 'imageUrl'>

/** One destination of the post a link can be shared for, with its provider mark. */
export interface ReviewLinkDestination {
    readonly publicationId: string
    readonly channelName: string
    readonly channel?: ReviewLinkDestinationChannel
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

export function PublicationReviewLinkDialog({
    projectId,
    destinations,
    requestId,
    timeZone,
    open,
    onOpenChange,
}: {
    readonly projectId: string
    readonly destinations: readonly ReviewLinkDestination[]
    /** Set when the link hangs on a pending approval request; null shares the post alone. */
    readonly requestId?: string | null
    readonly timeZone: string
    readonly open: boolean
    readonly onOpenChange: (open: boolean) => void
}) {
    return (
        <Dialog onOpenChange={onOpenChange} open={open}>
            <DialogContent>
                <DialogHeader>
                    <DialogTitle>{m.review_links_title()}</DialogTitle>
                </DialogHeader>
                {open && destinations.length > 0 ? (
                    <ReviewLinkForm
                        projectId={projectId}
                        destinations={destinations}
                        requestId={requestId ?? null}
                        timeZone={timeZone}
                    />
                ) : null}
            </DialogContent>
        </Dialog>
    )
}

function ReviewLinkForm({
    projectId,
    destinations,
    requestId,
    timeZone,
}: {
    readonly projectId: string
    readonly destinations: readonly ReviewLinkDestination[]
    readonly requestId: string | null
    readonly timeZone: string
}) {
    const queryClient = useQueryClient()
    const { locale } = useLanguage()
    // The first destination in the order the caller passed (project channel order).
    const [publicationId, setPublicationId] = useState(destinations[0]!.publicationId)
    const selected = destinations.find(destination => destination.publicationId === publicationId)
    const [reviewerName, setReviewerName] = useState('')
    const [reviewerEmail, setReviewerEmail] = useState('')
    const [expiry, setExpiry] = useState<ExpiryDays>('7')
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const [shareUrl, setShareUrl] = useState<string | null>(null)
    const [copied, setCopied] = useState(false)
    const linksQuery = useQuery({
        queryKey: projectQueryKeys.publicationReviewLinks(projectId, publicationId),
        queryFn: () => api.listPublicationReviewLinks(projectId, publicationId),
        staleTime: 15_000,
    })
    const links = linksQuery.data?.links ?? []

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
                ...(requestId === null ? {} : { requestId }),
                reviewerName: name,
                ...(reviewerEmail.trim() === '' ? {} : { reviewerEmail: reviewerEmail.trim() }),
                expiresInDays: Number(expiry) as 1 | 7 | 30,
            })
            setShareUrl(created.url)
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
        // The address stays on screen: a refused copy must not claim it was made.
        setCopied(await copyToClipboard(shareUrl))
    }

    return (
        <div className="space-y-4">
            <p className="text-sm text-muted-foreground">{m.review_links_intro()}</p>
            {destinations.length > 1 ? (
                <Field className="gap-1.5">
                    <FieldLabel htmlFor={`review-link-destination-${publicationId}`}>
                        {m.add_destination_channel()}
                    </FieldLabel>
                    <Select
                        onValueChange={value => {
                            if (value !== null) setPublicationId(value)
                        }}
                        value={publicationId}>
                        <SelectTrigger id={`review-link-destination-${publicationId}`}>
                            <SelectValue>{selected?.channelName}</SelectValue>
                        </SelectTrigger>
                        <SelectContent>
                            {destinations.map(destination => (
                                <SelectItem
                                    key={destination.publicationId}
                                    value={destination.publicationId}>
                                    <span className="flex items-center gap-2">
                                        {destination.channel ? (
                                            <ChannelAvatar
                                                channel={destination.channel}
                                                size="2xs"
                                            />
                                        ) : null}
                                        <span dir="auto">{destination.channelName}</span>
                                    </span>
                                </SelectItem>
                            ))}
                        </SelectContent>
                    </Select>
                </Field>
            ) : null}
            <Field className="gap-1.5">
                <FieldLabel htmlFor={`review-link-name-${publicationId}`}>
                    {m.review_links_reviewer_label()}
                </FieldLabel>
                <Input
                    id={`review-link-name-${publicationId}`}
                    onChange={event => {
                        setReviewerName(event.target.value)
                        setError(null)
                    }}
                    value={reviewerName}
                />
            </Field>
            <Field className="gap-1.5">
                <FieldLabel htmlFor={`review-link-email-${publicationId}`}>
                    {m.review_links_email()}
                </FieldLabel>
                <Input
                    id={`review-link-email-${publicationId}`}
                    onChange={event => setReviewerEmail(event.target.value)}
                    type="email"
                    value={reviewerEmail}
                />
            </Field>
            <Field className="gap-1.5">
                <FieldLabel htmlFor={`review-link-expiry-${publicationId}`}>
                    {m.review_links_validity_label()}
                </FieldLabel>
                <Select onValueChange={value => setExpiry(value as ExpiryDays)} value={expiry}>
                    <SelectTrigger id={`review-link-expiry-${publicationId}`}>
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
                        dir="ltr"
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
                <p className="text-xs text-destructive-foreground" role="alert">
                    {error}
                </p>
            )}
            {linksQuery.isLoadingError ? (
                <ListErrorNote onRetry={() => void linksQuery.refetch()} />
            ) : null}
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
                                </span>
                                {link.state === 'active' ? (
                                    <span className="block text-xs text-muted-foreground">
                                        {m.review_links_valid_until({
                                            date: formatProjectDateTime(
                                                link.expiresAt,
                                                timeZone,
                                                locale
                                            ),
                                        })}
                                    </span>
                                ) : null}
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
