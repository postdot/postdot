import { Button, buttonVariants } from '@postdot/ui/components/button'
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from '@postdot/ui/components/dialog'
import { DropdownMenuItem } from '@postdot/ui/components/dropdown-menu'
import { toast } from '@postdot/ui/components/toast'
import { TrashBinTrashIcon } from '@solar-icons/react/linear/trash-bin-trash'
import { Link } from '@tanstack/react-router'
import { useEffect, useState } from 'react'

import {
    api,
    ApiError,
    formatApiError,
    type Publication,
    type PublicationEditorState,
    type PublisherConnection,
} from '@/lib/api'
import { useProjectDashboard } from '@/lib/dashboard-context'
import { useLanguage } from '@/lib/i18n'
import * as m from '@/paraglide/messages.js'
import { providerForProfile } from '@/providers/registry'

export function PublicationRemoteRemovalDialog({
    channelId,
    channelLabel,
    confirmDisabled = false,
    error,
    isThread = false,
    onConfirm,
    onOpenChange,
    open,
    pending,
    platformName,
    platformNote,
    projectId,
    requiresReconnect = false,
    unpublish = false,
    retraction = false,
}: {
    readonly channelId: string
    readonly channelLabel: string
    readonly confirmDisabled?: boolean
    readonly error?: string | null
    readonly isThread?: boolean
    readonly onConfirm: () => Promise<void>
    readonly onOpenChange: (open: boolean) => void
    readonly open: boolean
    readonly pending: boolean
    readonly platformName: string
    readonly platformNote?: string
    readonly projectId: string
    readonly requiresReconnect?: boolean
    readonly unpublish?: boolean
    readonly retraction?: boolean
}) {
    useLanguage()

    const action = unpublish
        ? m.publication_remote_removal_dev_action()
        : retraction
          ? m.publication_remote_removal_custom_action()
          : m.publication_remote_removal_confirm({ platform: platformName })
    const progress = unpublish
        ? m.publication_remote_removal_dev_pending()
        : retraction
          ? m.publication_remote_removal_custom_pending()
          : m.publication_remote_removal_removing({ platform: platformName })

    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent className="max-w-md" data-publication-remote-removal-dialog="true">
                <DialogHeader>
                    <DialogTitle>
                        {unpublish
                            ? m.publication_remote_removal_dev_title()
                            : retraction
                              ? m.publication_remote_removal_custom_title()
                              : m.publication_remote_removal_title({ platform: platformName })}
                    </DialogTitle>
                    <DialogDescription>
                        {unpublish
                            ? m.publication_remote_removal_dev_description({
                                  channel: channelLabel,
                              })
                            : retraction
                              ? m.publication_remote_removal_custom_description({
                                    channel: channelLabel,
                                })
                              : m.publication_remote_removal_description({
                                    platform: platformName,
                                    channel: channelLabel,
                                })}
                    </DialogDescription>
                </DialogHeader>
                {isThread ? (
                    <p className="text-sm text-muted-foreground">
                        {m.publication_remote_removal_thread_note({ platform: platformName })}
                    </p>
                ) : null}
                {platformNote ? (
                    <p className="text-sm text-muted-foreground">{platformNote}</p>
                ) : null}
                {error ? (
                    <div className="space-y-2" role="alert">
                        <p className="text-sm text-state-failed">{error}</p>
                        {requiresReconnect ? (
                            <Link
                                data-publication-remote-removal-reconnect="true"
                                className={buttonVariants({ variant: 'secondary', size: 'sm' })}
                                to="/dashboard/projects/$projectId/channels"
                                params={{ projectId }}
                                hash={`publisher-connection-${channelId}`}
                                onClick={() => onOpenChange(false)}>
                                {m.publication_reconnect_channel()}
                            </Link>
                        ) : null}
                    </div>
                ) : null}
                <DialogFooter>
                    <Button
                        type="button"
                        variant="ghost"
                        onClick={() => onOpenChange(false)}
                        disabled={pending}>
                        {m.common_cancel()}
                    </Button>
                    <Button
                        type="button"
                        variant="destructive"
                        data-publication-remote-removal-confirm="true"
                        disabled={pending || confirmDisabled}
                        aria-busy={pending}
                        onClick={() => void onConfirm()}>
                        {pending ? progress : action}
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    )
}

const REMOTE_REMOVAL_STALE_AFTER_MS = 2 * 60_000

/**
 * How a published channel is taken down on its platform: deleted (most platforms), unpublished
 * back to a draft (DEV) or retracted through a configured request (Custom HTTP). Shared by the
 * channel line, the channel menu and the calendar quick view so all three say the same thing.
 */
export function publicationRemovalTraits(
    editor: PublicationEditorState,
    connection: PublisherConnection | null
) {
    const provider = providerForProfile(editor.profile.profile)
    const execution = editor.profile.profile.execution
    const retraction = execution.kind === 'declarative_http' && execution.retraction !== undefined
    const platformName =
        provider?.name ?? (retraction ? m.publication_remote_removal_custom_http() : undefined)
    const unpublish = provider?.unpublishesOnRemoteRemoval === true
    const window = provider?.remoteRemovalWindow
    const publishedAt = editor.publication.publishedAt
    const channelLabel =
        provider && connection
            ? `${editor.channel.name} (${provider.accountLabel(connection)})`
            : retraction && connection
              ? `${editor.channel.name} (${connection.externalAccountName ?? connection.externalAccountId})`
              : editor.channel.name
    return {
        provider,
        platformName,
        unpublish,
        retraction,
        supported: provider?.supportsRemoteRemoval === true || retraction,
        unsupportedReason: provider?.remoteRemovalUnsupported?.(connection),
        window,
        deadline: window && publishedAt !== null ? publishedAt + window.durationMs : null,
        channelLabel,
    }
}

export type PublicationRemovalTraits = ReturnType<typeof publicationRemovalTraits>

/** Why the platform refuses removal right now (wrong login, window closed), if it does. */
export function publicationRemovalUnavailable(
    traits: PublicationRemovalTraits,
    publication: Pick<Publication, 'remoteRemoval'>,
    now = Date.now()
) {
    if (publication.remoteRemoval?.state === 'ambiguous') return m.platform_review_instruction()
    if (traits.unsupportedReason) return traits.unsupportedReason
    if (!traits.window) return undefined
    return publication.remoteRemoval?.errorCode === 'removal_window_expired' ||
        traits.deadline === null ||
        now >= traits.deadline
        ? traits.window.unavailable()
        : undefined
}

/** The label of the removal action: retry wording when an earlier attempt did not settle. */
export function publicationRemovalActionLabel(
    traits: PublicationRemovalTraits,
    publication: Pick<Publication, 'remoteRemoval'>
) {
    if (traits.unpublish) return m.publication_remote_removal_dev_action()
    if (traits.retraction) return m.publication_remote_removal_custom_action()
    const state = publication.remoteRemoval?.state
    return state === 'failed'
        ? m.publication_remote_removal_retry_action({ platform: traits.platformName ?? '' })
        : m.publication_remote_removal_action({ platform: traits.platformName ?? '' })
}

/**
 * State and confirmation of "Delete on {platform}" for one published channel, shared by every
 * surface that offers it (the channel menu on the post page, the calendar quick view). `offered`
 * says whether to show the action at all; `unavailable` explains a platform refusal, with the
 * action shown disabled. `dialog` is the confirmation to render next to it.
 */
export function usePublicationRemoteRemoval({
    editor,
    enabled,
    getAccessEpoch = () => 0,
    onRefresh,
    onAccessRefused,
}: {
    readonly editor: PublicationEditorState | undefined
    /** The person may remove published posts and nothing else blocks the channel. */
    readonly enabled: boolean
    readonly getAccessEpoch?: () => number
    readonly onRefresh: () => Promise<unknown>
    readonly onAccessRefused?: () => void
}) {
    const { connections } = useProjectDashboard()
    const [open, setOpen] = useState(false)
    const [pending, setPending] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const [requiresReconnect, setRequiresReconnect] = useState(false)
    const [, refreshWindow] = useState(0)
    const connection = editor
        ? (connections.find(item => item.channelId === editor.channel.id) ?? null)
        : null
    const traits = editor ? publicationRemovalTraits(editor, connection) : null
    const publication = editor?.publication
    const remote = publication?.remoteRemoval ?? null
    const offered =
        enabled &&
        traits !== null &&
        traits.supported &&
        publication?.state === 'published' &&
        publication.deliveryMode === 'automatic' &&
        remote?.state !== 'removed' &&
        // A claim outlives its lease only when the server stopped mid-removal; the next
        // attempt recovers it.
        !(
            remote?.state === 'running' &&
            remote.requestedAt !== null &&
            Date.now() - remote.requestedAt < REMOTE_REMOVAL_STALE_AFTER_MS
        )
    const unavailable =
        offered && traits && publication
            ? publicationRemovalUnavailable(traits, publication)
            : undefined
    const deadline = offered ? (traits?.deadline ?? null) : null
    // A window that closes while the page is open disables the action at that moment.
    useEffect(() => {
        if (deadline === null) return
        const remaining = deadline - Date.now()
        if (remaining <= 0) return
        const timer = setTimeout(() => refreshWindow(value => value + 1), remaining)
        return () => clearTimeout(timer)
    }, [deadline])

    function start() {
        if (unavailable) return
        setError(null)
        setRequiresReconnect(false)
        setOpen(true)
    }

    function changeOpen(nextOpen: boolean) {
        if (pending) return
        setOpen(nextOpen)
        if (!nextOpen) {
            setError(null)
            setRequiresReconnect(false)
        }
    }

    async function confirm() {
        if (!traits?.platformName || !publication || !offered || pending) return
        const refusal = publicationRemovalUnavailable(traits, publication)
        if (refusal) {
            setError(refusal)
            return
        }
        const epoch = getAccessEpoch()
        setPending(true)
        setError(null)
        setRequiresReconnect(false)
        try {
            const response = await api.removePublicationFromPlatform(
                publication.projectId,
                publication.id,
                publication.externalId ? { expectedExternalId: publication.externalId } : undefined
            )
            if (getAccessEpoch() !== epoch) return
            await onRefresh()
            if (getAccessEpoch() !== epoch) return
            const removal = response.remoteRemoval
            if (removal.state === 'removed') {
                setOpen(false)
                toast.add({
                    title: traits.unpublish
                        ? m.publication_remote_removal_dev_unpublished()
                        : traits.retraction
                          ? m.publication_remote_removal_custom_completed()
                          : m.publication_remote_removal_toast_removed({
                                platform: traits.platformName,
                            }),
                    type: 'success',
                })
                return
            }
            let message: string = traits.unpublish
                ? m.publication_remote_removal_dev_failed()
                : traits.retraction
                  ? m.publication_remote_removal_custom_failed()
                  : m.publication_remote_removal_failed({ platform: traits.platformName })
            if (removal.errorCode === 'removal_window_expired' && traits.window) {
                message = traits.window.unavailable()
            } else if (removal.requiresReconnect) {
                message =
                    removal.errorCode === 'delete_permission_required'
                        ? m.publication_remote_removal_reconnect({ platform: traits.platformName })
                        : m.publication_remote_removal_reconnect_continue()
            } else if (removal.state === 'ambiguous') {
                message = traits.unpublish
                    ? m.publication_remote_removal_dev_ambiguous()
                    : traits.retraction
                      ? m.publication_remote_removal_custom_ambiguous()
                      : m.publication_remote_removal_ambiguous({ platform: traits.platformName })
            }
            setError(message)
            setRequiresReconnect(removal.requiresReconnect)
        } catch (caught) {
            if (getAccessEpoch() !== epoch) return
            if (caught instanceof ApiError && [403, 404].includes(caught.status))
                onAccessRefused?.()
            setError(formatApiError(caught))
        } finally {
            setPending(false)
        }
    }

    const dialog =
        editor && traits?.platformName && traits.supported ? (
            <PublicationRemoteRemovalDialog
                open={open}
                onOpenChange={changeOpen}
                pending={pending}
                platformName={traits.platformName}
                unpublish={traits.unpublish}
                retraction={traits.retraction}
                platformNote={unavailable ? undefined : traits.provider?.remoteRemovalNote?.()}
                channelId={editor.channel.id}
                channelLabel={traits.channelLabel}
                projectId={editor.publication.projectId}
                isThread={(editor.threadMessages?.length ?? 0) > 1}
                error={unavailable ?? error}
                confirmDisabled={Boolean(unavailable)}
                requiresReconnect={!unavailable && requiresReconnect}
                onConfirm={confirm}
            />
        ) : null

    return {
        offered,
        unavailable,
        pending,
        start,
        dialog,
        channelLabel: traits?.channelLabel ?? editor?.channel.name ?? '',
        label: traits && publication ? publicationRemovalActionLabel(traits, publication) : '',
    }
}

/** The removal entry of a channel or post menu; a platform refusal shows disabled with its reason. */
export function RemoteRemovalMenuItem({
    removal,
    disabled = false,
    publicationId,
}: {
    readonly removal: ReturnType<typeof usePublicationRemoteRemoval>
    readonly disabled?: boolean
    readonly publicationId: string
}) {
    if (!removal.offered) return null
    const reasonId = `remote-removal-limit-${publicationId}`
    return (
        <DropdownMenuItem
            data-publication-action="remove-remote"
            disabled={disabled || removal.pending || Boolean(removal.unavailable)}
            aria-describedby={removal.unavailable ? reasonId : undefined}
            onClick={removal.start}
            variant="destructive"
            className="items-start">
            <TrashBinTrashIcon aria-hidden="true" className="mt-0.5" />
            <span className="min-w-0">
                {removal.label}
                {removal.unavailable ? (
                    <span id={reasonId} className="block max-w-64 text-xs text-muted-foreground">
                        {removal.unavailable}
                    </span>
                ) : null}
            </span>
        </DropdownMenuItem>
    )
}
