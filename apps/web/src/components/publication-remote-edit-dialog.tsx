import type { RemoteEditContent } from '@postdot/core'
import { Button } from '@postdot/ui/components/button'
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from '@postdot/ui/components/dialog'
import { Input } from '@postdot/ui/components/input'
import { Textarea } from '@postdot/ui/components/textarea'
import { toast } from '@postdot/ui/components/toast'
import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'

import { api, ApiError, formatApiError } from '@/lib/api'
import { randomId } from '@/lib/random-id'
import * as m from '@/paraglide/messages.js'
import { providerRegistry } from '@/providers/registry'

type EditDetails = Awaited<ReturnType<typeof api.getPublicationPlatformEdit>>
type EditField = keyof RemoteEditContent

function value(content: RemoteEditContent, field: EditField) {
    return field === 'tags' ? (content.tags ?? []).join(', ') : (content[field] ?? '')
}

function label(field: EditField, notice: EditDetails['notice'], providerId: string) {
    switch (field) {
        case 'text':
            return notice === 'caption' ? m.publication_edit_caption() : m.profile_field_body()
        case 'title':
            return m.profile_field_headline()
        case 'tags':
            return m.publication_edit_tags()
        case 'coverUrl':
            return m.publication_edit_cover()
        case 'canonicalUrl':
            return providerRegistry.get(providerId)?.fieldLabels?.['/canonical_url']?.() ?? field
        case 'series':
            return providerRegistry.get(providerId)?.fieldLabels?.['/series']?.() ?? field
    }
}

function editError(error: unknown) {
    return error instanceof ApiError && error.code === 'destination_changed'
        ? m.publication_edit_destination_changed()
        : formatApiError(error)
}

interface Props {
    projectId: string
    publicationId: string
    platform: string
    providerId: string
    channel: string
    thread: boolean
    onClose: () => void
    onUpdated: () => Promise<unknown>
    onAccessRefused: () => void
}

export function PublicationRemoteEditDialog(props: Props) {
    const details = useQuery({
        queryKey: ['publication-platform-edit', props.projectId, props.publicationId],
        queryFn: () => api.getPublicationPlatformEdit(props.projectId, props.publicationId),
        gcTime: 0,
        refetchOnWindowFocus: false,
        refetchOnReconnect: false,
        retry: false,
    })
    const [changes, setChanges] = useState<Partial<Record<EditField, string>>>({})
    const [confirmation, setConfirmation] = useState<{
        details: EditDetails
        requestId: string
    } | null>(null)
    const [pending, setPending] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const [uncertain, setUncertain] = useState(false)
    const info = confirmation?.details ?? details.data
    const dirty =
        info?.fields.filter(
            field => changes[field] !== undefined && changes[field] !== value(info.content, field)
        ) ?? []

    async function confirm() {
        if (!confirmation || pending || uncertain) return
        const content = Object.fromEntries(
            dirty.map(field => {
                const text = changes[field]!
                if (field === 'tags')
                    return [
                        field,
                        text
                            .split(',')
                            .map(tag => tag.trim())
                            .filter(Boolean),
                    ]
                if (field === 'coverUrl' || field === 'canonicalUrl' || field === 'series') {
                    return [field, text.trim() || null]
                }
                return [field, text]
            })
        )
        setPending(true)
        setError(null)
        try {
            const outcome = await api.editPublicationOnPlatform(
                props.projectId,
                props.publicationId,
                {
                    requestId: confirmation.requestId,
                    expectedExternalId: confirmation.details.externalId,
                    expectedRevision: confirmation.details.revision,
                    content,
                }
            )
            if (outcome.state === 'updated') {
                props.onClose()
                toast.add({
                    type: 'success',
                    title: m.publication_edit_updated({ platform: props.platform }),
                })
                await props.onUpdated()
                return
            }
            if (outcome.state === 'failed') setConfirmation(null)
            setUncertain(outcome.state === 'uncertain')
            setError(
                outcome.state === 'uncertain'
                    ? m.publication_edit_uncertain({ platform: props.platform })
                    : outcome.message
            )
        } catch (caught) {
            if (caught instanceof ApiError && [401, 403, 404].includes(caught.status))
                props.onAccessRefused()
            setError(editError(caught))
        } finally {
            setPending(false)
        }
    }

    return (
        <Dialog
            open
            onOpenChange={open => {
                if (!open && !pending) props.onClose()
            }}>
            <DialogContent size="form" className="max-h-[90dvh] overflow-y-auto">
                <DialogHeader>
                    <DialogTitle>
                        {m.publication_edit_action({ platform: props.platform })}
                    </DialogTitle>
                    <DialogDescription>
                        {confirmation
                            ? m.publication_edit_confirmation({
                                  platform: props.platform,
                                  channel: props.channel,
                              })
                            : props.channel}
                    </DialogDescription>
                </DialogHeader>
                {details.isPending ? <p role="status">{m.common_loading()}</p> : null}
                {details.error ? <p role="alert">{editError(details.error)}</p> : null}
                {props.thread ? (
                    <p className="text-sm text-muted-foreground">
                        {m.publication_edit_thread_first()}
                    </p>
                ) : null}
                {info?.notice === 'one_edit' ? (
                    <p className="text-sm text-muted-foreground">
                        {m.publication_edit_once_notice({ platform: props.platform })}
                    </p>
                ) : null}
                {info?.notice === 'poll_votes' ? (
                    <p className="text-sm text-muted-foreground">
                        {m.publication_edit_poll_votes()}
                    </p>
                ) : null}
                {info && !confirmation ? (
                    <div className="space-y-3">
                        {info.fields.map(field => {
                            const fieldValue = changes[field] ?? value(info.content, field)
                            const onChange = (next: string) =>
                                setChanges(previous => ({ ...previous, [field]: next }))
                            return (
                                <label key={field} className="block space-y-1.5 text-sm">
                                    <span>{label(field, info.notice, props.providerId)}</span>
                                    {field === 'text' ? (
                                        <Textarea
                                            value={fieldValue}
                                            rows={6}
                                            maxLength={info.maxTextLength}
                                            onChange={event => onChange(event.target.value)}
                                        />
                                    ) : (
                                        <Input
                                            value={fieldValue}
                                            onChange={event => onChange(event.target.value)}
                                        />
                                    )}
                                </label>
                            )
                        })}
                    </div>
                ) : null}
                {confirmation && info ? (
                    <dl className="max-h-56 space-y-3 overflow-y-auto rounded-md border border-border p-3 text-sm">
                        {dirty.map(field => (
                            <div key={field}>
                                <dt className="font-medium">
                                    {label(field, info.notice, props.providerId)}
                                </dt>
                                <dd className="whitespace-pre-wrap break-words text-muted-foreground">
                                    {changes[field]?.trim() || m.publication_edit_clear_field()}
                                </dd>
                            </div>
                        ))}
                    </dl>
                ) : null}
                {error ? (
                    <p role="alert" className="text-sm text-state-failed">
                        {error}
                    </p>
                ) : null}
                <DialogFooter>
                    <Button
                        type="button"
                        variant="ghost"
                        disabled={pending}
                        onClick={() => {
                            if (confirmation && !uncertain) {
                                setConfirmation(null)
                                setError(null)
                            } else {
                                props.onClose()
                            }
                        }}>
                        {confirmation && !uncertain ? m.common_back() : m.common_cancel()}
                    </Button>
                    {!uncertain ? (
                        <Button
                            type="button"
                            disabled={pending || !dirty.length}
                            aria-busy={pending}
                            onClick={() => {
                                if (confirmation) void confirm()
                                else if (info)
                                    setConfirmation({
                                        details: info,
                                        requestId: randomId(),
                                    })
                            }}>
                            {confirmation
                                ? m.publication_edit_confirm()
                                : m.publication_edit_review()}
                        </Button>
                    ) : null}
                </DialogFooter>
            </DialogContent>
        </Dialog>
    )
}
