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
import { Switch } from '@postdot/ui/components/switch'
import { RssIcon } from '@solar-icons/react/linear/rss'
import { TrashBinMinimalisticIcon } from '@solar-icons/react/linear/trash-bin-minimalistic'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useState, type FormEvent } from 'react'

import {
    SettingsCard,
    SettingsErrorState,
    SettingsLoadingState,
    SettingsRow,
    SettingsSection,
    SettingsStatusLine,
} from '@/components/settings-layout'
import { StatusText } from '@/components/status-text'
import { api, formatApiError } from '@/lib/api'
import { useProjectDashboard } from '@/lib/dashboard-context'
import { formatDateTime } from '@/lib/format'
import { useLanguage } from '@/lib/i18n'
import { formatMessageNumber } from '@/lib/message-number'
import { projectQueryKeys } from '@/lib/project-query-keys'
import * as m from '@/paraglide/messages.js'

export interface ProjectFeedRow {
    readonly id: string
    readonly url: string
    readonly title: string | null
    readonly enabled: boolean
    readonly lastPolledAt: number | null
    readonly nextPollAt: number | null
    readonly consecutiveFailures: number
    readonly lastError: string | null
    readonly createdAt: number
    readonly updatedAt: number
}

export interface ProjectFeedsData {
    readonly feeds: readonly ProjectFeedRow[]
    readonly enabled: boolean
    readonly installationEnabled: boolean
    readonly canManage: boolean
}

/** Where a feed lives: host and path, without the scheme. */
function endpointLabel(url: string): string {
    try {
        const parsed = new URL(url)
        return `${parsed.host}${parsed.pathname === '/' ? '' : parsed.pathname}`
    } catch {
        return url
    }
}

export function feedDisplayName(feed: Pick<ProjectFeedRow, 'title' | 'url'>): string {
    const title = feed.title?.trim() ?? ''
    return title !== '' ? title : endpointLabel(feed.url)
}

/**
 * The last poll failure as a plain sentence. The stored error is a short code
 * or a technical line from the poller; the known codes name what happened in
 * the reader's language, and anything else is shown as stored.
 */
export function feedErrorMessage(error: string): string {
    const trimmed = error.trim()
    if (trimmed === 'response_too_large' || trimmed === 'too_large')
        return m.feeds_error_too_large_message()
    if (trimmed === 'too_deep') return m.feeds_error_too_deep_message()
    if (trimmed === 'malformed') return m.feeds_error_malformed_message()
    if (trimmed === 'not_a_feed') return m.feeds_error_not_feed_message()
    if (trimmed.startsWith('invalid_url')) return m.feeds_error_invalid_url_message()
    const redirect = /^redirect_not_followed:.*?\b(\d{3})\b/.exec(trimmed)
    if (redirect) {
        return m.feeds_error_redirect_message({
            status: formatMessageNumber(Number(redirect[1])),
        })
    }
    const answered = /the feed answered (\d{3})/.exec(trimmed)
    if (answered) {
        return m.feeds_error_answered_message({
            status: formatMessageNumber(Number(answered[1])),
        })
    }
    return trimmed
}

function isPublicHttpsUrl(value: string): boolean {
    try {
        const parsed = new URL(value)
        return (
            parsed.protocol === 'https:' &&
            parsed.username === '' &&
            parsed.password === '' &&
            parsed.hash === ''
        )
    } catch {
        return false
    }
}

/**
 * A project's RSS and Atom feeds. Everyone in the project can see the feeds
 * and whether checks are on; only editors can change them, because a feed
 * spends outbound requests under the project's name. New items from a feed
 * arrive as draft posts; nothing is published for anyone.
 */
export function ProjectFeedsSection() {
    const { locale } = useLanguage()
    const queryClient = useQueryClient()
    const { access, project } = useProjectDashboard()
    const queryKey = projectQueryKeys.feeds(project.id)
    const query = useQuery({
        queryKey,
        queryFn: () => api.listProjectFeeds(project.id),
    })

    async function invalidate() {
        await queryClient.invalidateQueries({ queryKey })
    }

    const data = query.data
    return (
        <SettingsSection id="project-feeds" info={m.feeds_description()} title={m.feeds_title()}>
            {query.isPending ? (
                <SettingsLoadingState label={m.common_loading()} />
            ) : query.isError ? (
                <SettingsErrorState
                    message={formatApiError(query.error)}
                    onRetry={() => void query.refetch()}
                    retryLabel={m.common_retry()}
                />
            ) : data ? (
                <ProjectFeedsView
                    data={{
                        feeds: data.feeds,
                        enabled: data.enabled,
                        installationEnabled: data.installationEnabled,
                        canManage: data.canManage && access.canWrite(),
                    }}
                    locale={locale}
                    timeZone={project.timeZone}
                    onRefusal={caught => access.reportRefusal(caught)}
                    onToggleProject={enabled => api.saveProjectFeedSettings(project.id, enabled)}
                    onAddFeed={async input => {
                        await api.createProjectFeed(project.id, input)
                        await invalidate()
                    }}
                    onUpdateFeed={async (feedId, input) => {
                        await api.updateProjectFeed(project.id, feedId, input)
                        await invalidate()
                    }}
                    onRemoveFeed={async feedId => {
                        await api.deleteProjectFeed(project.id, feedId)
                        await invalidate()
                    }}
                />
            ) : null}
        </SettingsSection>
    )
}

export function ProjectFeedsView({
    data,
    locale,
    timeZone,
    onRefusal,
    onToggleProject,
    onAddFeed,
    onUpdateFeed,
    onRemoveFeed,
}: {
    readonly data: ProjectFeedsData
    readonly locale: string
    readonly timeZone: string
    readonly onRefusal: (caught: unknown) => void
    readonly onToggleProject: (enabled: boolean) => Promise<unknown>
    readonly onAddFeed: (input: { url: string; title: string | null }) => Promise<unknown>
    readonly onUpdateFeed: (
        feedId: string,
        input: { title?: string | null; enabled?: boolean }
    ) => Promise<unknown>
    readonly onRemoveFeed: (feedId: string) => Promise<unknown>
}) {
    const [busyKey, setBusyKey] = useState<string | null>(null)
    const [error, setError] = useState<string | null>(null)
    const [url, setUrl] = useState('')
    const [name, setName] = useState('')
    const [urlError, setUrlError] = useState<string | null>(null)
    const [editingFeedId, setEditingFeedId] = useState<string | null>(null)
    const [editName, setEditName] = useState('')
    const [removeTarget, setRemoveTarget] = useState<ProjectFeedRow | null>(null)

    async function guarded(key: string, action: () => Promise<void>) {
        if (busyKey !== null) return
        setBusyKey(key)
        setError(null)
        try {
            await action()
        } catch (caught) {
            onRefusal(caught)
            setError(formatApiError(caught))
        } finally {
            setBusyKey(null)
        }
    }

    function submitAdd(event: FormEvent<HTMLFormElement>) {
        event.preventDefault()
        if (busyKey !== null) return
        const target = url.trim()
        if (!isPublicHttpsUrl(target)) {
            setUrlError(m.feeds_invalid_url_message())
            return
        }
        setUrlError(null)
        void guarded('add', async () => {
            await onAddFeed({
                url: target,
                title: name.trim() === '' ? null : name.trim(),
            })
            setUrl('')
            setName('')
        })
    }

    async function toggleProject(enabled: boolean) {
        await guarded('settings', async () => {
            await onToggleProject(enabled)
        })
    }

    const sectionError =
        error !== null && removeTarget === null && editingFeedId === null ? error : null

    return (
        <>
            <SettingsCard>
                <SettingsRow
                    control={
                        <Switch
                            aria-busy={busyKey === 'settings'}
                            checked={data.enabled}
                            disabled={busyKey !== null || !data.canManage}
                            id="project-feeds-switch"
                            onCheckedChange={next => void toggleProject(next)}
                        />
                    }
                    description={m.feeds_enable_description()}
                    htmlFor="project-feeds-switch"
                    title={m.feeds_enable_label()}
                />
                <div className="border-t border-border">
                    {data.feeds.length === 0 ? (
                        <p className="px-4 py-3 text-sm text-muted-foreground">{m.feeds_empty()}</p>
                    ) : (
                        <div className="divide-y divide-border/60">
                            {data.feeds.map(feed => (
                                <ProjectFeedRowItem
                                    key={feed.id}
                                    busyKey={busyKey}
                                    canManage={data.canManage}
                                    editName={editingFeedId === feed.id ? editName : ''}
                                    editing={editingFeedId === feed.id}
                                    error={error}
                                    feed={feed}
                                    locale={locale}
                                    timeZone={timeZone}
                                    onCancelEdit={() => {
                                        setEditingFeedId(null)
                                        setEditName('')
                                        setError(null)
                                    }}
                                    onEditNameChange={setEditName}
                                    onRemoveRequest={() => setRemoveTarget(feed)}
                                    onSaveRename={title =>
                                        guarded(`rename:${feed.id}`, async () => {
                                            await onUpdateFeed(feed.id, { title })
                                            setEditingFeedId(null)
                                            setEditName('')
                                        })
                                    }
                                    onStartEdit={() => {
                                        setEditingFeedId(feed.id)
                                        setEditName(feed.title ?? '')
                                        setError(null)
                                    }}
                                    onToggleFeed={next =>
                                        void guarded(`pause:${feed.id}`, async () => {
                                            await onUpdateFeed(feed.id, { enabled: next })
                                        })
                                    }
                                />
                            ))}
                        </div>
                    )}
                </div>
                {data.canManage ? (
                    <form
                        className="border-t border-border px-4 py-3"
                        noValidate
                        onSubmit={submitAdd}>
                        <div className="flex flex-wrap items-end gap-3">
                            <label className="flex min-w-52 flex-[2] flex-col gap-1 text-xs font-medium">
                                <span>{m.feeds_url_label()}</span>
                                <Input
                                    aria-describedby="project-feed-url-hint"
                                    autoCapitalize="none"
                                    autoComplete="off"
                                    disabled={busyKey !== null}
                                    id="project-feed-url"
                                    inputMode="url"
                                    onChange={event => setUrl(event.target.value)}
                                    placeholder="https://"
                                    spellCheck={false}
                                    type="text"
                                    value={url}
                                />
                                <span
                                    className="font-normal text-muted-foreground"
                                    id="project-feed-url-hint">
                                    {m.feeds_url_hint()}
                                </span>
                            </label>
                            <label className="flex min-w-36 flex-1 flex-col gap-1 text-xs font-medium">
                                <span>{m.feeds_name_label()}</span>
                                <Input
                                    autoComplete="off"
                                    disabled={busyKey !== null}
                                    id="project-feed-name"
                                    maxLength={300}
                                    onChange={event => setName(event.target.value)}
                                    spellCheck={false}
                                    type="text"
                                    value={name}
                                />
                            </label>
                            <Button
                                aria-busy={busyKey === 'add'}
                                disabled={busyKey !== null || url.trim() === ''}
                                size="sm"
                                type="submit"
                                variant="outline">
                                {m.feeds_add_button()}
                            </Button>
                        </div>
                        {urlError ? (
                            <p className="mt-2 text-sm text-state-failed" role="alert">
                                {urlError}
                            </p>
                        ) : null}
                    </form>
                ) : null}
            </SettingsCard>
            {data.installationEnabled ? null : (
                <div className="mt-3">
                    <SettingsStatusLine warning>
                        {m.feeds_installation_paused_notice()}
                    </SettingsStatusLine>
                </div>
            )}
            {sectionError ? (
                <div className="mt-3">
                    <SettingsErrorState message={sectionError} />
                </div>
            ) : null}
            <RemoveFeedDialog
                error={removeTarget !== null ? error : null}
                feed={removeTarget}
                pending={
                    busyKey !== null &&
                    removeTarget !== null &&
                    busyKey === `remove:${removeTarget.id}`
                }
                onCancel={() => {
                    setRemoveTarget(null)
                    setError(null)
                }}
                onConfirm={() => {
                    if (removeTarget === null) return
                    const target = removeTarget
                    void guarded(`remove:${target.id}`, async () => {
                        await onRemoveFeed(target.id)
                        setRemoveTarget(null)
                    })
                }}
            />
        </>
    )
}

export function ProjectFeedRowItem({
    busyKey,
    canManage,
    editName,
    editing,
    error,
    feed,
    locale,
    timeZone,
    onCancelEdit,
    onEditNameChange,
    onRemoveRequest,
    onSaveRename,
    onStartEdit,
    onToggleFeed,
}: {
    readonly busyKey: string | null
    readonly canManage: boolean
    readonly editName: string
    readonly editing: boolean
    readonly error: string | null
    readonly feed: ProjectFeedRow
    readonly locale: string
    readonly timeZone: string
    readonly onCancelEdit: () => void
    readonly onEditNameChange: (next: string) => void
    readonly onRemoveRequest: () => void
    readonly onSaveRename: (title: string | null) => Promise<void>
    readonly onStartEdit: () => void
    readonly onToggleFeed: (next: boolean) => void
}) {
    const pending = busyKey !== null
    const pausePending = busyKey === `pause:${feed.id}`
    const renamePending = busyKey === `rename:${feed.id}`
    const title = feedDisplayName(feed)
    const hasTitle = (feed.title?.trim() ?? '') !== ''

    if (editing) {
        return (
            <form
                className="px-4 py-3"
                noValidate
                onSubmit={event => {
                    event.preventDefault()
                    if (pending) return
                    const trimmed = editName.trim()
                    void onSaveRename(trimmed === '' ? null : trimmed)
                }}>
                <div className="flex flex-wrap items-end gap-3">
                    <label className="flex min-w-36 flex-1 flex-col gap-1 text-xs font-medium">
                        <span>{m.feeds_name_label()}</span>
                        <Input
                            autoComplete="off"
                            disabled={pending}
                            maxLength={300}
                            onChange={event => onEditNameChange(event.target.value)}
                            spellCheck={false}
                            type="text"
                            value={editName}
                        />
                    </label>
                    <Button aria-busy={renamePending} disabled={pending} size="sm" type="submit">
                        {m.common_save()}
                    </Button>
                    <Button
                        disabled={pending}
                        onClick={onCancelEdit}
                        size="sm"
                        type="button"
                        variant="ghost">
                        {m.common_cancel()}
                    </Button>
                </div>
                {error ? (
                    <p className="mt-2 text-sm text-state-failed" role="alert">
                        {error}
                    </p>
                ) : null}
            </form>
        )
    }

    return (
        <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-2 px-4 py-3">
            <span className="flex min-w-52 flex-1 items-start gap-3">
                <span
                    aria-hidden="true"
                    className="mt-0.5 flex w-8 shrink-0 justify-center text-muted-foreground">
                    <RssIcon className="size-[18px]" />
                </span>
                <span className="min-w-0">
                    <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <span className="text-sm font-medium break-all">{title}</span>
                        {feed.enabled ? null : (
                            <StatusText tone="attention">{m.feeds_paused_label()}</StatusText>
                        )}
                    </span>
                    {hasTitle ? (
                        <span className="mt-0.5 block text-xs text-muted-foreground break-all">
                            {endpointLabel(feed.url)}
                        </span>
                    ) : null}
                    {feed.enabled ? (
                        <span className="mt-0.5 block text-xs text-muted-foreground">
                            {feed.nextPollAt !== null
                                ? m.feeds_next_check_message({
                                      when: formatDateTime(feed.nextPollAt, timeZone, locale),
                                  })
                                : m.feeds_not_checked_message()}
                        </span>
                    ) : null}
                    {feed.lastError ? (
                        <span className="mt-0.5 block text-xs text-state-failed">
                            {m.feeds_last_check_failed_message({
                                error: feedErrorMessage(feed.lastError),
                            })}
                        </span>
                    ) : null}
                </span>
            </span>
            {canManage ? (
                <span className="flex shrink-0 flex-wrap items-center gap-1">
                    <Button
                        aria-busy={pausePending}
                        disabled={pending}
                        onClick={() => onToggleFeed(!feed.enabled)}
                        size="sm"
                        variant="ghost">
                        {feed.enabled ? m.feeds_pause_button() : m.feeds_resume_button()}
                    </Button>
                    <Button disabled={pending} onClick={onStartEdit} size="sm" variant="ghost">
                        {m.common_edit()}
                    </Button>
                    <Button disabled={pending} onClick={onRemoveRequest} size="sm" variant="ghost">
                        {m.feeds_remove_button()}
                    </Button>
                </span>
            ) : null}
        </div>
    )
}

export function RemoveFeedDialog({
    error,
    feed,
    pending,
    onCancel,
    onConfirm,
}: {
    readonly error: string | null
    readonly feed: ProjectFeedRow | null
    readonly pending: boolean
    readonly onCancel: () => void
    readonly onConfirm: () => void
}) {
    return (
        <Dialog
            open={feed !== null}
            onOpenChange={open => {
                if (!open) onCancel()
            }}>
            <DialogContent>
                <RemoveFeedDialogContent
                    error={error}
                    feedName={feed ? feedDisplayName(feed) : ''}
                    pending={pending}
                    onCancel={onCancel}
                    onConfirm={onConfirm}
                />
            </DialogContent>
        </Dialog>
    )
}

/** The confirmation body on its own, so its copy and pending state render without a portal. */
export function RemoveFeedDialogContent({
    error,
    feedName,
    pending,
    onCancel,
    onConfirm,
}: {
    readonly error: string | null
    readonly feedName: string
    readonly pending: boolean
    readonly onCancel: () => void
    readonly onConfirm: () => void
}) {
    return (
        <>
            <DialogHeader>
                <DialogTitle>{m.feeds_remove_title()}</DialogTitle>
                <DialogDescription className="break-words">{feedName}</DialogDescription>
            </DialogHeader>
            <p className="text-sm text-muted-foreground">{m.feeds_remove_description()}</p>
            <p className="text-sm text-muted-foreground">{m.feeds_remove_note()}</p>
            {error ? (
                <p className="text-sm text-state-failed" role="alert">
                    {error}
                </p>
            ) : null}
            <DialogFooter>
                <Button disabled={pending} onClick={onCancel} type="button" variant="ghost">
                    {m.common_cancel()}
                </Button>
                <Button
                    aria-busy={pending}
                    disabled={pending}
                    onClick={onConfirm}
                    type="button"
                    variant="destructive">
                    <TrashBinMinimalisticIcon aria-hidden="true" />
                    {m.feeds_remove_button()}
                </Button>
            </DialogFooter>
        </>
    )
}
