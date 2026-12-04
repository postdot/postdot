import { Button } from '@postdot/ui/components/button'
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogHeader,
    DialogTitle,
} from '@postdot/ui/components/dialog'
import { Input } from '@postdot/ui/components/input'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'

import { api, formatApiError } from '@/lib/api'
import { useLanguage } from '@/lib/i18n'
import { refreshPublicationResources } from '@/lib/project-query-invalidation'
import { projectQueryKeys } from '@/lib/project-query-keys'
import * as m from '@/paraglide/messages.js'

type Attempt = Awaited<ReturnType<typeof api.listPlatformActions>>['actions'][number]

function actionLabel(attempt: Attempt) {
    switch (attempt.action) {
        case 'pin':
            return attempt.requestedActive ? m.platform_review_pin() : m.platform_review_unpin()
        case 'like':
            return attempt.requestedActive ? m.platform_review_like() : m.platform_review_unlike()
        case 'repost':
            return attempt.requestedActive
                ? m.platform_review_repost()
                : m.platform_review_undo_repost()
        case 'edit':
            return m.platform_review_edit()
        case 'remove':
            return m.platform_review_remove()
        case 'comment':
            return m.platform_review_comment()
        case 'quote':
            return m.platform_review_quote()
        case 'reply':
            return m.platform_review_reply()
    }
}

export function PublicationPlatformReview({
    projectId,
    publicationId,
    externalUrl,
    refreshKey,
    onRefresh,
}: {
    projectId: string
    publicationId: string
    externalUrl: string | null
    refreshKey: string
    onRefresh: () => Promise<unknown>
}) {
    useLanguage()
    const queryClient = useQueryClient()
    const attempts = useQuery({
        queryKey: [
            ...projectQueryKeys.data(projectId),
            'platform-review',
            publicationId,
            refreshKey,
        ],
        queryFn: () => api.listPlatformActions(projectId, publicationId),
        retry: false,
    })
    const [opened, setOpened] = useState(false)
    const [selected, setSelected] = useState<Attempt | null>(null)
    const [externalId, setExternalId] = useState('')
    const [quoteUrl, setQuoteUrl] = useState('')
    const [pending, setPending] = useState(false)
    const [error, setError] = useState<string | null>(null)
    async function resolve(observed: 'done' | 'not_done') {
        if (!selected || pending) return
        setPending(true)
        setError(null)
        try {
            await api.resolvePlatformAction(projectId, publicationId, {
                action: selected.action,
                attemptId: selected.id,
                observed,
                externalId: observed === 'done' ? externalId.trim() || undefined : undefined,
                externalUrl:
                    observed === 'done' && selected.action === 'quote'
                        ? quoteUrl.trim() || undefined
                        : undefined,
            })
            setSelected(null)
            setOpened(false)
            await Promise.all([
                refreshPublicationResources(queryClient, projectId),
                queryClient.invalidateQueries({
                    queryKey: projectQueryKeys.publicationEditor(projectId, publicationId),
                }),
                onRefresh(),
            ])
        } catch (caught) {
            setError(formatApiError(caught))
        } finally {
            setPending(false)
        }
    }

    if (!attempts.data?.actions.length && !opened) return null
    return (
        <Dialog
            open={opened}
            onOpenChange={open => {
                if (pending) return
                setOpened(open)
                setSelected(null)
                setExternalId('')
                setQuoteUrl('')
                setError(null)
            }}>
            <Button size="sm" variant="secondary" onClick={() => setOpened(true)}>
                {m.platform_review_status()}
            </Button>
            <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto border-0">
                <DialogHeader>
                    <DialogTitle>{m.platform_review_title()}</DialogTitle>
                    <DialogDescription>
                        {selected?.action === 'remove'
                            ? m.platform_review_remove_instruction()
                            : m.platform_review_instruction()}
                    </DialogDescription>
                </DialogHeader>
                {externalUrl && /^https?:\/\//i.test(externalUrl) ? (
                    <a
                        className="text-sm text-link hover:underline"
                        href={externalUrl}
                        target="_blank"
                        rel="noreferrer">
                        {m.platform_review_open()}
                    </a>
                ) : null}
                {selected ? (
                    <div className="space-y-4">
                        <p className="text-sm font-medium">{actionLabel(selected)}</p>
                        {selected.text ? (
                            <p className="break-words text-sm text-muted-foreground">
                                {selected.text}
                            </p>
                        ) : null}
                        {selected.action === 'comment' ||
                        selected.action === 'reply' ||
                        selected.action === 'quote' ||
                        (selected.action === 'repost' && selected.requestedActive) ? (
                            <label className="block space-y-2 text-sm">
                                <span>
                                    {selected.action === 'quote'
                                        ? m.publication_outcome_external_id_label()
                                        : m.platform_review_external_id()}
                                </span>
                                <Input
                                    value={externalId}
                                    onChange={event => setExternalId(event.target.value)}
                                    maxLength={2048}
                                    disabled={pending}
                                />
                            </label>
                        ) : null}
                        {selected.action === 'quote' ? (
                            <label className="block space-y-2 text-sm">
                                <span>{m.publication_outcome_external_url_label()}</span>
                                <Input
                                    value={quoteUrl}
                                    onChange={event => setQuoteUrl(event.target.value)}
                                    type="url"
                                    maxLength={2048}
                                    disabled={pending}
                                />
                            </label>
                        ) : null}
                        <div className="flex flex-wrap gap-2">
                            <Button
                                variant="secondary"
                                disabled={
                                    pending || (selected.action === 'quote' && !externalId.trim())
                                }
                                onClick={() => void resolve('done')}>
                                {m.platform_review_done()}
                            </Button>
                            <Button
                                variant="secondary"
                                disabled={pending}
                                onClick={() => void resolve('not_done')}>
                                {m.platform_review_not_done()}
                            </Button>
                        </div>
                    </div>
                ) : (
                    <div className="flex flex-wrap gap-2">
                        {attempts.data?.actions.map(attempt => (
                            <Button
                                key={attempt.action + ':' + attempt.id}
                                variant="secondary"
                                onClick={() => setSelected(attempt)}>
                                {actionLabel(attempt)}
                                {attempt.text ? ` · ${attempt.text.slice(0, 40)}` : ''}
                            </Button>
                        ))}
                    </div>
                )}
                {error ? (
                    <p role="alert" className="text-sm text-destructive">
                        {error}
                    </p>
                ) : null}
            </DialogContent>
        </Dialog>
    )
}
