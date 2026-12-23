import { Button } from '@postdot/ui/components/button'
import { Checkbox } from '@postdot/ui/components/checkbox'
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from '@postdot/ui/components/dialog'
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuSeparator,
    DropdownMenuTrigger,
} from '@postdot/ui/components/dropdown-menu'
import { Field, FieldDescription, FieldError, FieldLabel } from '@postdot/ui/components/field'
import { IconButton } from '@postdot/ui/components/icon-button'
import { Input } from '@postdot/ui/components/input'
import { toast } from '@postdot/ui/components/toast'
import { MenuDotsIcon } from '@solar-icons/react/linear/menu-dots'
import { PlugIcon } from '@solar-icons/react/linear/plug'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'

import { EmptyState } from '@/components/empty-state'
import { ListErrorNote } from '@/components/query-error-state'
import { CopyableSecretBox } from '@/components/secret-box'
import {
    SettingsCard,
    SettingsErrorState,
    SettingsLoadingState,
    SettingsRow,
    SettingsSection,
} from '@/components/settings-layout'
import { StatusText } from '@/components/status-text'
import { api, formatApiError, webhookEventTypes, type WebhookEventType } from '@/lib/api'
import { formatDateTime } from '@/lib/format'
import { useLanguage } from '@/lib/i18n'
import * as m from '@/paraglide/messages.js'

const DEFAULT_EVENTS: readonly WebhookEventType[] = [
    'publication.due',
    'publication.published',
    'publication.failed',
    'publication.needs_review',
]

function eventLabel(type: WebhookEventType): string {
    switch (type) {
        case 'post.created':
            return m.webhook_event_post_created()
        case 'post.updated':
            return m.webhook_event_post_updated()
        case 'post.deleted':
            return m.webhook_event_post_deleted()
        case 'post.restored':
            return m.webhook_event_post_restored()
        case 'publication.scheduled':
            return m.webhook_event_scheduled()
        case 'publication.cancelled':
            return m.webhook_event_cancelled()
        case 'publication.review_requested':
            return m.webhook_event_review_requested()
        case 'publication.review_decided':
            return m.webhook_event_review_decided()
        case 'publication.due':
            return m.webhook_event_due()
        case 'publication.published':
            return m.webhook_event_published()
        case 'publication.removed':
            return m.webhook_event_removed()
        case 'publication.failed':
            return m.webhook_event_failed()
        case 'publication.needs_review':
            return m.webhook_event_needs_review()
    }
}

function deliveryEventLabel(type: string): string {
    if (type === 'webhook.test') return m.webhook_event_test()
    if ((webhookEventTypes as readonly string[]).includes(type)) {
        return eventLabel(type as WebhookEventType)
    }
    return type
}

/** Where a subscription sends: host and path, without the scheme. */
function endpointLabel(url: string): string {
    try {
        const parsed = new URL(url)
        return `${parsed.host}${parsed.pathname === '/' ? '' : parsed.pathname}`
    } catch {
        return url
    }
}

/**
 * SPEC-014: a project's webhook subscriptions. Each sends chosen events, signed, to one
 * endpoint; the signing secret appears once, when it is created or replaced.
 */
export function ProjectWebhooksSection({
    projectId,
    timeZone,
    canManage,
}: {
    readonly projectId: string
    readonly timeZone: string
    readonly canManage: boolean
}) {
    const { locale } = useLanguage()
    const queryClient = useQueryClient()
    const queryKey = ['project', projectId, 'webhooks'] as const
    const webhooks = useQuery({
        queryKey,
        queryFn: () => api.listWebhooks(projectId),
        enabled: canManage,
    })
    const [creating, setCreating] = useState(false)
    const [secret, setSecret] = useState<{ value: string; rotated: boolean } | null>(null)
    const [deliveriesFor, setDeliveriesFor] = useState<string | null>(null)
    const [deleting, setDeleting] = useState<string | null>(null)
    const [error, setError] = useState<string | null>(null)
    const [busy, setBusy] = useState(false)

    // The signing secret is shown once: leaving or reloading the page
    // (including a back-forward-cache restore) drops it for good.
    useEffect(() => {
        if (secret === null) return
        const clear = () => setSecret(null)
        const onPageShow = (event: PageTransitionEvent) => {
            if (event.persisted) clear()
        }
        window.addEventListener('pagehide', clear)
        window.addEventListener('pageshow', onPageShow)
        return () => {
            window.removeEventListener('pagehide', clear)
            window.removeEventListener('pageshow', onPageShow)
        }
    }, [secret])

    if (!canManage) return null

    async function run(action: () => Promise<unknown>) {
        setBusy(true)
        setError(null)
        try {
            await action()
            await queryClient.invalidateQueries({ queryKey })
        } catch (caught) {
            setError(formatApiError(caught))
        } finally {
            setBusy(false)
        }
    }

    async function sendTestEvent(webhookId: string) {
        setBusy(true)
        setError(null)
        try {
            const { delivery } = await api.testWebhook(projectId, webhookId)
            await queryClient.invalidateQueries({
                queryKey: ['project', projectId, 'webhooks', webhookId, 'deliveries'],
            })
            if (delivery.status === 'delivered') {
                toast.add({
                    title:
                        delivery.responseStatus !== null
                            ? m.webhooks_test_delivered({ status: delivery.responseStatus })
                            : m.webhooks_test_delivered_no_status(),
                    type: 'success',
                })
            } else {
                // Status only: the response body stays in the deliveries
                // dialog, never dumped into a toast.
                toast.add({
                    title:
                        delivery.responseStatus !== null
                            ? m.webhooks_test_failed_status({ status: delivery.responseStatus })
                            : m.webhooks_test_failed(),
                    type: 'error',
                })
            }
        } catch (caught) {
            toast.add({
                title: m.webhooks_test_failed(),
                description: formatApiError(caught),
                type: 'error',
            })
        } finally {
            setBusy(false)
        }
    }

    const list = webhooks.data?.webhooks ?? []
    return (
        <SettingsSection
            id="project-webhooks"
            title={m.webhooks_title()}
            info={m.webhooks_description()}
            action={
                <Button size="sm" variant="outline" onClick={() => setCreating(true)}>
                    {m.webhooks_add()}
                </Button>
            }>
            {error ? <SettingsErrorState message={error} /> : null}
            {webhooks.isPending ? (
                <SettingsLoadingState label={m.common_loading()} />
            ) : webhooks.data === undefined ? (
                <ListErrorNote onRetry={() => void webhooks.refetch()} />
            ) : list.length === 0 ? (
                <EmptyState
                    icon={<PlugIcon aria-hidden="true" />}
                    layout="compact"
                    title={m.webhooks_empty()}
                />
            ) : (
                <SettingsCard>
                    {list.map(webhook => (
                        <SettingsRow
                            key={webhook.id}
                            icon={<PlugIcon />}
                            title={
                                <span className="flex flex-wrap items-center gap-x-2">
                                    <span className="break-all">{endpointLabel(webhook.url)}</span>
                                    {webhook.state === 'paused' ? (
                                        <StatusText tone="attention">
                                            {m.webhooks_paused()}
                                        </StatusText>
                                    ) : null}
                                </span>
                            }
                            description={webhook.events.map(eventLabel).join(', ')}
                            control={
                                <div className="flex items-center gap-1">
                                    <Button
                                        size="sm"
                                        variant="ghost"
                                        onClick={() => setDeliveriesFor(webhook.id)}>
                                        {m.webhooks_deliveries()}
                                    </Button>
                                    <DropdownMenu>
                                        <DropdownMenuTrigger
                                            render={
                                                <IconButton
                                                    size="icon-sm"
                                                    variant="ghost"
                                                    disabled={busy}
                                                    label={m.webhooks_actions({
                                                        endpoint: endpointLabel(webhook.url),
                                                    })}
                                                />
                                            }>
                                            <MenuDotsIcon aria-hidden="true" />
                                        </DropdownMenuTrigger>
                                        <DropdownMenuContent align="end">
                                            <DropdownMenuItem
                                                onClick={() => void sendTestEvent(webhook.id)}>
                                                {m.webhooks_send_test()}
                                            </DropdownMenuItem>
                                            <DropdownMenuItem
                                                onClick={() =>
                                                    void run(() =>
                                                        webhook.state === 'paused'
                                                            ? api.resumeWebhook(
                                                                  projectId,
                                                                  webhook.id
                                                              )
                                                            : api.pauseWebhook(
                                                                  projectId,
                                                                  webhook.id
                                                              )
                                                    )
                                                }>
                                                {webhook.state === 'paused'
                                                    ? m.webhooks_resume()
                                                    : m.webhooks_pause()}
                                            </DropdownMenuItem>
                                            <DropdownMenuItem
                                                onClick={() =>
                                                    void run(async () => {
                                                        const rotated =
                                                            await api.rotateWebhookSecret(
                                                                projectId,
                                                                webhook.id
                                                            )
                                                        setSecret({
                                                            value: rotated.secret,
                                                            rotated: true,
                                                        })
                                                    })
                                                }>
                                                {m.webhooks_rotate()}
                                            </DropdownMenuItem>
                                            <DropdownMenuSeparator />
                                            <DropdownMenuItem
                                                variant="destructive"
                                                onClick={() => setDeleting(webhook.id)}>
                                                {m.webhooks_delete()}
                                            </DropdownMenuItem>
                                        </DropdownMenuContent>
                                    </DropdownMenu>
                                </div>
                            }
                        />
                    ))}
                </SettingsCard>
            )}

            <CreateWebhookDialog
                open={creating}
                onOpenChange={setCreating}
                onCreate={async (url, events) => {
                    const created = await api.createWebhook(projectId, { url, events })
                    await queryClient.invalidateQueries({ queryKey })
                    setCreating(false)
                    setSecret({ value: created.secret, rotated: false })
                }}
            />
            <SecretDialog secret={secret} onClose={() => setSecret(null)} />
            <Dialog open={deleting !== null} onOpenChange={open => !open && setDeleting(null)}>
                <DialogContent>
                    <DialogHeader>
                        <DialogTitle>{m.webhooks_delete_title()}</DialogTitle>
                        <DialogDescription>{m.webhooks_delete_description()}</DialogDescription>
                    </DialogHeader>
                    <DialogFooter>
                        <Button variant="ghost" onClick={() => setDeleting(null)}>
                            {m.common_cancel()}
                        </Button>
                        <Button
                            variant="destructive"
                            disabled={busy}
                            onClick={() => {
                                const id = deleting
                                setDeleting(null)
                                if (id) void run(() => api.deleteWebhook(projectId, id))
                            }}>
                            {m.webhooks_delete()}
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>
            <DeliveriesDialog
                projectId={projectId}
                webhookId={deliveriesFor}
                locale={locale}
                timeZone={timeZone}
                onClose={() => setDeliveriesFor(null)}
            />
        </SettingsSection>
    )
}

function CreateWebhookDialog({
    open,
    onOpenChange,
    onCreate,
}: {
    readonly open: boolean
    readonly onOpenChange: (open: boolean) => void
    readonly onCreate: (url: string, events: WebhookEventType[]) => Promise<void>
}) {
    const [url, setUrl] = useState('')
    const [events, setEvents] = useState<readonly WebhookEventType[]>(DEFAULT_EVENTS)
    const [error, setError] = useState<string | null>(null)
    const [pending, setPending] = useState(false)

    function reset(next: boolean) {
        if (!next) {
            setUrl('')
            setEvents(DEFAULT_EVENTS)
            setError(null)
        }
        onOpenChange(next)
    }

    return (
        <Dialog open={open} onOpenChange={reset}>
            <DialogContent size="form">
                <form
                    className="grid gap-4"
                    noValidate
                    onSubmit={event => {
                        event.preventDefault()
                        setError(null)
                        const target = url.trim()
                        let valid = target.length > 0
                        if (valid) {
                            try {
                                new URL(target)
                            } catch {
                                valid = false
                            }
                        }
                        if (!valid) {
                            setError(m.api_invalid_webhook_url())
                            return
                        }
                        setPending(true)
                        onCreate(target, [...events])
                            .then(() => {
                                setUrl('')
                                setEvents(DEFAULT_EVENTS)
                            })
                            .catch(caught => setError(formatApiError(caught)))
                            .finally(() => setPending(false))
                    }}>
                    <DialogHeader>
                        <DialogTitle>{m.webhooks_add()}</DialogTitle>
                        <DialogDescription>{m.webhooks_create_description()}</DialogDescription>
                    </DialogHeader>
                    <Field>
                        <FieldLabel htmlFor="webhook-url">{m.webhooks_url()}</FieldLabel>
                        <Input
                            id="webhook-url"
                            type="text"
                            inputMode="url"
                            placeholder="https://"
                            value={url}
                            aria-invalid={error ? true : undefined}
                            onChange={event => setUrl(event.target.value)}
                        />
                        <FieldDescription>{m.webhooks_url_hint()}</FieldDescription>
                        {error ? <FieldError>{error}</FieldError> : null}
                    </Field>
                    <fieldset className="grid gap-2">
                        <legend className="mb-1 text-sm font-medium">{m.webhooks_events()}</legend>
                        <div className="grid gap-x-4 gap-y-2 page-sm:grid-cols-2">
                            {webhookEventTypes.map(type => (
                                <label key={type} className="flex items-center gap-2 text-sm">
                                    <Checkbox
                                        checked={events.includes(type)}
                                        onCheckedChange={checked =>
                                            setEvents(current =>
                                                checked
                                                    ? [...current, type]
                                                    : current.filter(item => item !== type)
                                            )
                                        }
                                    />
                                    {eventLabel(type)}
                                </label>
                            ))}
                        </div>
                    </fieldset>
                    <DialogFooter>
                        <Button type="button" variant="ghost" onClick={() => reset(false)}>
                            {m.common_cancel()}
                        </Button>
                        <Button type="submit" disabled={pending || events.length === 0}>
                            {m.webhooks_create()}
                        </Button>
                    </DialogFooter>
                </form>
            </DialogContent>
        </Dialog>
    )
}

function SecretDialog({
    secret,
    onClose,
}: {
    readonly secret: { value: string; rotated: boolean } | null
    readonly onClose: () => void
}) {
    return (
        <Dialog
            open={secret !== null}
            onOpenChange={open => {
                if (!open) onClose()
            }}>
            <DialogContent>
                <DialogHeader>
                    <DialogTitle>{m.webhooks_secret_title()}</DialogTitle>
                    <DialogDescription>
                        {secret?.rotated ? m.webhooks_secret_rotated() : m.webhooks_secret_hint()}
                    </DialogDescription>
                </DialogHeader>
                <CopyableSecretBox
                    buttonProps={{ variant: 'outline' }}
                    copiedLabel={m.webhooks_copied()}
                    label={m.webhooks_copy()}
                    text={secret?.value ?? ''}
                />
                <DialogFooter>
                    <Button onClick={onClose}>{m.webhooks_done()}</Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    )
}

function DeliveriesDialog({
    projectId,
    webhookId,
    locale,
    timeZone,
    onClose,
}: {
    readonly projectId: string
    readonly webhookId: string | null
    readonly locale: string
    readonly timeZone: string
    readonly onClose: () => void
}) {
    const deliveries = useQuery({
        queryKey: ['project', projectId, 'webhooks', webhookId, 'deliveries'],
        queryFn: () => api.listWebhookDeliveries(projectId, webhookId!),
        enabled: webhookId !== null,
    })
    const items = deliveries.data?.deliveries ?? []
    return (
        <Dialog open={webhookId !== null} onOpenChange={open => !open && onClose()}>
            <DialogContent size="form">
                <DialogHeader>
                    <DialogTitle>{m.webhooks_deliveries_title()}</DialogTitle>
                    <DialogDescription>{m.webhooks_deliveries_description()}</DialogDescription>
                </DialogHeader>
                {deliveries.isPending ? (
                    <SettingsLoadingState label={m.common_loading()} />
                ) : deliveries.data === undefined ? (
                    <ListErrorNote onRetry={() => void deliveries.refetch()} />
                ) : items.length === 0 ? (
                    <EmptyState
                        icon={<PlugIcon aria-hidden="true" />}
                        layout="compact"
                        title={m.webhooks_deliveries_empty()}
                    />
                ) : (
                    <ul className="max-h-96 divide-y divide-border overflow-y-auto text-sm">
                        {items.map(delivery => (
                            <li
                                key={delivery.id}
                                className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 py-2">
                                <span className="min-w-0">
                                    <span className="font-medium">
                                        {deliveryEventLabel(delivery.eventType)}
                                    </span>
                                    <span className="ms-2 text-xs text-muted-foreground">
                                        {formatDateTime(delivery.createdAt, timeZone, locale)}
                                    </span>
                                </span>
                                <span className="flex items-center gap-3 text-xs">
                                    {delivery.responseStatus !== null ? (
                                        <span className="tabular-nums text-muted-foreground">
                                            HTTP {delivery.responseStatus}
                                        </span>
                                    ) : null}
                                    {delivery.manual ? (
                                        <span className="text-muted-foreground">
                                            {m.common_manual()}
                                        </span>
                                    ) : null}
                                    <StatusText
                                        tone={
                                            delivery.status === 'delivered'
                                                ? 'positive'
                                                : delivery.status === 'failed'
                                                  ? 'critical'
                                                  : 'attention'
                                        }>
                                        {delivery.status === 'delivered'
                                            ? m.webhooks_status_delivered()
                                            : delivery.status === 'failed'
                                              ? m.webhooks_status_failed()
                                              : delivery.status === 'retrying'
                                                ? m.webhooks_status_retrying()
                                                : m.webhooks_status_pending()}
                                    </StatusText>
                                </span>
                                {delivery.responseExcerpt ? (
                                    <p className="w-full text-xs break-all text-muted-foreground">
                                        {delivery.responseExcerpt}
                                    </p>
                                ) : null}
                            </li>
                        ))}
                    </ul>
                )}
            </DialogContent>
        </Dialog>
    )
}
