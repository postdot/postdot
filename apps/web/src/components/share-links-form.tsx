import { Button } from '@postdot/ui/components/button'
import { Checkbox } from '@postdot/ui/components/checkbox'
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

import { ListErrorNote } from '@/components/query-error-state'
import { api, formatApiError } from '@/lib/api'
import { copyToClipboard } from '@/lib/clipboard'
import { formatProjectDateTime } from '@/lib/date-time'
import { useLanguage } from '@/lib/i18n'
import * as m from '@/paraglide/messages.js'

/**
 * The form behind a share link: create one, copy the address it returns once,
 * and turn the existing ones off. One form serves the project settings section
 * (a calendar for the project) and the client dialog (a calendar or a report
 * for the client group), so both surfaces word and behave the same.
 */

export type ShareLinkScope =
    | { readonly kind: 'project'; readonly projectId: string }
    | { readonly kind: 'client'; readonly workspaceId: string; readonly clientId: string }

type ShareLink = Awaited<ReturnType<typeof api.listProjectShareLinks>>['links'][number]

type ExpiryChoice = '7' | '30' | '90' | 'never'
type PeriodChoice = '7' | '30' | '90'
type LinkKind = 'calendar' | 'report'

function expiryLabel(choice: ExpiryChoice): string {
    switch (choice) {
        case '7':
            return m.share_links_seven_days()
        case '30':
            return m.share_links_thirty_days()
        case '90':
            return m.share_links_ninety_days()
        case 'never':
            return m.share_links_no_expiration()
    }
}

function periodLabel(choice: PeriodChoice): string {
    switch (choice) {
        case '7':
            return m.share_links_seven_days()
        case '30':
            return m.share_links_thirty_days()
        case '90':
            return m.share_links_ninety_days()
    }
}

function stateLabel(link: ShareLink): string {
    switch (link.state) {
        case 'active':
            return m.share_links_state_active()
        case 'revoked':
            return m.review_links_state_revoked()
        case 'expired':
            return m.review_links_state_expired()
    }
}

function kindLabel(kind: LinkKind): string {
    return kind === 'calendar' ? m.nav_calendar() : m.share_links_kind_report()
}

export function ShareLinksForm({
    scope,
    timeZone,
}: {
    readonly scope: ShareLinkScope
    readonly timeZone: string
}) {
    const { locale } = useLanguage()
    const queryClient = useQueryClient()
    const queryKey =
        scope.kind === 'project'
            ? ['project-share-links', scope.projectId]
            : ['client-share-links', scope.workspaceId, scope.clientId]
    const linksQuery = useQuery({
        queryKey,
        queryFn: () =>
            scope.kind === 'project'
                ? api.listProjectShareLinks(scope.projectId)
                : api.listClientShareLinks(scope.workspaceId, scope.clientId),
        staleTime: 15_000,
    })
    const links = linksQuery.data?.links ?? []

    const [label, setLabel] = useState('')
    const [expiry, setExpiry] = useState<ExpiryChoice>('30')
    const [includeDrafts, setIncludeDrafts] = useState(false)
    const [linkKind, setLinkKind] = useState<LinkKind>('calendar')
    const [period, setPeriod] = useState<PeriodChoice>('30')
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const [shareUrl, setShareUrl] = useState<string | null>(null)
    const [copied, setCopied] = useState(false)

    async function refresh() {
        await queryClient.invalidateQueries({ queryKey })
    }

    async function create() {
        const trimmed = label.trim()
        if (trimmed === '') {
            setError(m.share_links_label_required())
            return
        }
        setBusy(true)
        setError(null)
        try {
            const expiresInDays = expiry === 'never' ? null : Number(expiry)
            const created =
                scope.kind === 'project'
                    ? await api.createProjectShareLink(scope.projectId, {
                          label: trimmed,
                          expiresInDays: expiresInDays as 7 | 30 | 90 | null,
                          includeDrafts,
                      })
                    : await api.createClientShareLink(scope.workspaceId, scope.clientId, {
                          kind: linkKind,
                          label: trimmed,
                          expiresInDays: expiresInDays as 7 | 30 | 90 | null,
                          ...(linkKind === 'calendar'
                              ? { includeDrafts }
                              : { periodDays: Number(period) as 7 | 30 | 90 }),
                      })
            setShareUrl(created.url)
            setCopied(false)
            setLabel('')
            setIncludeDrafts(false)
            await refresh()
        } catch (caught) {
            setError(formatApiError(caught))
        } finally {
            setBusy(false)
        }
    }

    async function revoke(shareLinkId: string) {
        setBusy(true)
        setError(null)
        try {
            if (scope.kind === 'project') {
                await api.revokeProjectShareLink(scope.projectId, shareLinkId)
            } else {
                await api.revokeClientShareLink(scope.workspaceId, scope.clientId, shareLinkId)
            }
            await refresh()
        } catch (caught) {
            setError(formatApiError(caught))
        } finally {
            setBusy(false)
        }
    }

    async function copy() {
        if (shareUrl === null) return
        // The address stays on screen: a refused copy must not claim it was made.
        setCopied(await copyToClipboard(shareUrl))
    }

    const fieldId =
        scope.kind === 'project'
            ? `project-share-${scope.projectId}`
            : `client-share-${scope.clientId}`

    return (
        <div className="space-y-4">
            <Field className="gap-1.5">
                <FieldLabel htmlFor={`${fieldId}-label`}>{m.share_links_label()}</FieldLabel>
                <Input
                    id={`${fieldId}-label`}
                    maxLength={120}
                    onChange={event => {
                        setLabel(event.target.value)
                        setError(null)
                    }}
                    placeholder={m.share_links_label_placeholder()}
                    value={label}
                />
            </Field>
            {scope.kind === 'client' ? (
                <Field className="gap-1.5">
                    <FieldLabel htmlFor={`${fieldId}-kind`}>
                        {m.share_links_kind_label()}
                    </FieldLabel>
                    <Select
                        onValueChange={value => setLinkKind(value as LinkKind)}
                        value={linkKind}>
                        <SelectTrigger id={`${fieldId}-kind`}>
                            <SelectValue>{kindLabel(linkKind)}</SelectValue>
                        </SelectTrigger>
                        <SelectContent>
                            <SelectItem value="calendar">{m.nav_calendar()}</SelectItem>
                            <SelectItem value="report">{m.share_links_kind_report()}</SelectItem>
                        </SelectContent>
                    </Select>
                </Field>
            ) : null}
            {scope.kind === 'client' && linkKind === 'report' ? (
                <Field className="gap-1.5">
                    <FieldLabel htmlFor={`${fieldId}-period`}>
                        {m.share_links_period_label()}
                    </FieldLabel>
                    <Select
                        onValueChange={value => setPeriod(value as PeriodChoice)}
                        value={period}>
                        <SelectTrigger id={`${fieldId}-period`}>
                            <SelectValue>{periodLabel(period)}</SelectValue>
                        </SelectTrigger>
                        <SelectContent>
                            <SelectItem value="7">{m.share_links_seven_days()}</SelectItem>
                            <SelectItem value="30">{m.share_links_thirty_days()}</SelectItem>
                            <SelectItem value="90">{m.share_links_ninety_days()}</SelectItem>
                        </SelectContent>
                    </Select>
                </Field>
            ) : null}
            {scope.kind === 'project' || linkKind === 'calendar' ? (
                <label className="flex cursor-pointer items-start gap-2">
                    <Checkbox
                        checked={includeDrafts}
                        className="mt-0.5 shrink-0"
                        disabled={busy}
                        onCheckedChange={checked => setIncludeDrafts(checked === true)}
                    />
                    <span className="space-y-0.5">
                        <span className="block text-sm">{m.share_links_include_drafts()}</span>
                        <span className="block text-xs text-muted-foreground">
                            {m.share_links_include_drafts_hint()}
                        </span>
                    </span>
                </label>
            ) : null}
            <Field className="gap-1.5">
                <FieldLabel htmlFor={`${fieldId}-expiry`}>
                    {m.review_links_validity_label()}
                </FieldLabel>
                <Select onValueChange={value => setExpiry(value as ExpiryChoice)} value={expiry}>
                    <SelectTrigger id={`${fieldId}-expiry`}>
                        <SelectValue>{expiryLabel(expiry)}</SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                        <SelectItem value="7">{m.share_links_seven_days()}</SelectItem>
                        <SelectItem value="30">{m.share_links_thirty_days()}</SelectItem>
                        <SelectItem value="90">{m.share_links_ninety_days()}</SelectItem>
                        <SelectItem value="never">{m.share_links_no_expiration()}</SelectItem>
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
            <div>
                <Button disabled={busy} onClick={() => void create()} type="button">
                    {m.review_links_create()}
                </Button>
            </div>
            {linksQuery.isPending ? (
                <p className="text-sm text-muted-foreground">{m.common_loading()}</p>
            ) : linksQuery.data === undefined ? (
                <ListErrorNote onRetry={() => void linksQuery.refetch()} />
            ) : links.length === 0 ? (
                <p className="text-sm text-muted-foreground">{m.share_links_empty()}</p>
            ) : (
                <ul className="divide-y divide-border rounded-lg border border-border">
                    {links.map(link => (
                        <li
                            className="flex flex-wrap items-center justify-between gap-2 px-3 py-2"
                            key={link.id}>
                            <span className="min-w-0 space-y-0.5">
                                <span className="block truncate text-sm font-medium" dir="auto">
                                    {link.label}
                                </span>
                                {scope.kind === 'client' ? (
                                    <span className="block text-xs text-muted-foreground">
                                        {kindLabel(link.kind)}
                                    </span>
                                ) : null}
                                <span className="block text-xs text-muted-foreground">
                                    {stateLabel(link)}
                                </span>
                                {link.state === 'active' && link.expiresAt !== null ? (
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
        </div>
    )
}
