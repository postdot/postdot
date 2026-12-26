import { isLatePost } from '@postdot/core'
import { isRemoteRemovalRunning } from '@postdot/core'
import { Button, buttonVariants } from '@postdot/ui/components/button'
import { CheckIcon } from '@solar-icons/react/linear/check'
import { RestartIcon } from '@solar-icons/react/linear/restart'
import { Link } from '@tanstack/react-router'
import { useState, type ReactNode } from 'react'

import { formatSchedule } from '@/components/dashboard-publication-parts'
import { ManualPublishConfirmDialog } from '@/components/manual-publish-confirm-dialog'
import type { Publication, PublisherConnection } from '@/lib/api'
import { useLanguage } from '@/lib/i18n'
import { publicationErrorText } from '@/lib/publication-lifecycle'
import {
    canRecordManualPublication,
    needsManualPublishConfirmation,
} from '@/lib/publication-lifecycle'
import * as m from '@/paraglide/messages.js'

/**
 * The channel's next action and anything that blocks it, above the content (UX-774). The
 * state and time live in the channel chip and the rarer actions (cancel, change channel, not
 * published after all, delete on the platform) in the channel menu, so this line appears only
 * when it has something to say: a problem to read, or Mark published, Retry, Reconnect, Edit.
 */
export function PublicationLifecyclePanel({
    connection,
    error,
    note,
    readOnly = false,
    onPublish,
    onRetry,
    pending = false,
    publication,
    remoteRemovalPlatform,
    remoteRemovalUnavailable,
    remoteRemovalUnpublish = false,
    remoteRemovalRetraction = false,
    retryDisabled = false,
    timeZone,
    trailing,
}: {
    readonly connection?: PublisherConnection | null
    /** The invoking surface's action error, shown inside the publish confirmation. */
    readonly error?: string | null
    /** A quiet fact about the published post, such as "Pinned on Mastodon". */
    readonly note?: ReactNode
    readonly readOnly?: boolean
    readonly onPublish?: (externalUrl?: string) => Promise<boolean>
    readonly onRetry?: () => void | Promise<unknown>
    readonly pending?: boolean
    readonly publication: Publication
    readonly remoteRemovalPlatform?: string
    readonly remoteRemovalUnavailable?: string
    readonly remoteRemovalUnpublish?: boolean
    readonly remoteRemovalRetraction?: boolean
    readonly retryDisabled?: boolean
    readonly timeZone: string
    /** The switch between reading and editing the channel, last on the line. */
    readonly trailing?: ReactNode
}) {
    const { locale } = useLanguage()
    const [publishConfirmOpen, setPublishConfirmOpen] = useState(false)
    const showManualAction = canRecordManualPublication(publication) && onPublish !== undefined
    const confirmFuturePublish = needsManualPublishConfirmation(publication)
    const showRetryAction =
        publication.state === 'failed' &&
        publication.deliveryMode === 'automatic' &&
        onRetry !== undefined
    const remoteRemoval = publication.remoteRemoval ?? null
    // A claim outlives its lease only when the server stopped mid-removal; the next attempt
    // recovers it from the channel menu.
    const remoteRemovalRunning = isRemoteRemovalRunning(remoteRemoval)
    const showRemoteReconnect =
        !remoteRemovalUnavailable &&
        publication.state === 'published' &&
        remoteRemoval?.state === 'failed' &&
        remoteRemoval.requiresReconnect
    const needsConnection =
        publication.deliveryMode === 'automatic' &&
        ['draft', 'scheduled', 'ready', 'failed'].includes(publication.state) &&
        connection !== undefined &&
        connection?.state !== 'active'
    // A connection problem and a delivery error can both hold; each is told.
    const connectionIssue = needsConnection ? (
        <p data-publication-connection-issue className="text-sm text-state-attention">
            {connection === null
                ? m.publication_connection_missing()
                : connection?.state === 'revoked'
                  ? m.publication_connection_revoked()
                  : m.publication_connection_reconnect()}
        </p>
    ) : null
    const message =
        publication.state === 'failed' && publication.errorMessage ? (
            <p
                className={`max-w-2xl break-words text-sm ${isLatePost(publication) ? 'text-state-attention' : 'text-state-failed'}`}
                data-publication-error="true">
                {publicationErrorText(publication)}
            </p>
        ) : publication.state === 'published' && remoteRemoval?.state === 'removed' ? (
            <p
                className="max-w-2xl text-sm text-muted-foreground"
                data-publication-remote-removed="true">
                {remoteRemovalUnpublish
                    ? m.publication_remote_removal_dev_unpublished()
                    : remoteRemovalRetraction
                      ? m.publication_remote_removal_custom_completed()
                      : remoteRemoval.removedAt !== null && remoteRemovalPlatform
                        ? remoteRemoval.removedBy
                            ? m.publication_remote_removal_removed_by({
                                  platform: remoteRemovalPlatform,
                                  name: remoteRemoval.removedBy.displayName,
                                  date: formatSchedule(remoteRemoval.removedAt, timeZone, locale),
                              })
                            : m.publication_remote_removal_removed_at({
                                  platform: remoteRemovalPlatform,
                                  date: formatSchedule(remoteRemoval.removedAt, timeZone, locale),
                              })
                        : m.publication_remote_removal_removed_status({
                              platform: remoteRemovalPlatform ?? '',
                          })}
            </p>
        ) : publication.state === 'published' && remoteRemoval?.state === 'ambiguous' ? (
            <p
                className="max-w-2xl break-words text-sm text-state-attention"
                data-publication-remote-removal-ambiguous="true">
                {remoteRemovalUnpublish
                    ? m.publication_remote_removal_dev_ambiguous()
                    : remoteRemovalRetraction
                      ? m.publication_remote_removal_custom_ambiguous()
                      : m.publication_remote_removal_ambiguous({
                            platform: remoteRemovalPlatform ?? '',
                        })}
            </p>
        ) : publication.state === 'published' && remoteRemovalRunning ? (
            <p
                className="max-w-2xl text-sm text-muted-foreground"
                data-publication-remote-removal-running="true">
                {remoteRemovalUnpublish
                    ? m.publication_remote_removal_dev_pending()
                    : remoteRemovalRetraction
                      ? m.publication_remote_removal_custom_pending()
                      : m.publication_remote_removal_removing({
                            platform: remoteRemovalPlatform ?? '',
                        })}
            </p>
        ) : publication.state === 'published' &&
          remoteRemoval?.state === 'failed' &&
          // Once the platform's window has closed, the channel menu says why instead.
          !(remoteRemovalUnavailable && remoteRemoval.errorCode === 'removal_window_expired') ? (
            <p
                className="max-w-2xl break-words text-sm text-state-failed"
                data-publication-remote-removal-failed="true">
                {remoteRemoval.requiresReconnect
                    ? remoteRemoval.errorCode === 'delete_permission_required'
                        ? m.publication_remote_removal_reconnect({
                              platform: remoteRemovalPlatform ?? '',
                          })
                        : m.publication_remote_removal_reconnect_continue()
                    : remoteRemovalUnpublish
                      ? m.publication_remote_removal_dev_failed()
                      : remoteRemovalRetraction
                        ? m.publication_remote_removal_custom_failed()
                        : m.publication_remote_removal_failed({
                              platform: remoteRemovalPlatform ?? '',
                          })}
            </p>
        ) : null
    const hasAction =
        showManualAction ||
        showRetryAction ||
        showRemoteReconnect ||
        needsConnection ||
        trailing !== undefined
    if (!message && !connectionIssue && !note && !hasAction) return null

    return (
        <div
            data-publication-lifecycle="true"
            data-publication-state={publication.state}
            className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-2">
            <div className="min-w-0 flex-1 space-y-1">
                {connectionIssue}
                {message}
                {note}
            </div>
            <div className="flex flex-wrap items-center gap-2">
                {needsConnection ? (
                    <Link
                        data-publication-connection-repair
                        className={buttonVariants({
                            variant: readOnly ? 'secondary' : 'default',
                            size: 'sm',
                        })}
                        to="/dashboard/projects/$projectId/channels"
                        params={{ projectId: publication.projectId }}
                        hash={`publisher-connection-${publication.channelId}`}>
                        {readOnly
                            ? m.nav_channels()
                            : connection === null
                              ? m.publication_connect_channel()
                              : m.publication_reconnect_channel()}
                    </Link>
                ) : null}
                {showRemoteReconnect ? (
                    <Link
                        data-publication-remote-removal-reconnect="true"
                        className={buttonVariants({
                            variant: readOnly ? 'secondary' : 'default',
                            size: 'sm',
                        })}
                        to="/dashboard/projects/$projectId/channels"
                        params={{ projectId: publication.projectId }}
                        hash={`publisher-connection-${publication.channelId}`}>
                        {readOnly ? m.nav_channels() : m.publication_reconnect_channel()}
                    </Link>
                ) : null}
                {trailing}
                {showRetryAction ? (
                    <Button
                        data-publication-action="retry"
                        variant={needsConnection ? 'secondary' : 'default'}
                        disabled={pending || retryDisabled}
                        onClick={onRetry}
                        size="sm">
                        <RestartIcon aria-hidden="true" />
                        {isLatePost(publication)
                            ? m.composer_publish_now_label()
                            : m.publication_retry_delivery()}
                    </Button>
                ) : null}
                {showManualAction ? (
                    <Button
                        data-publication-action="record-published"
                        disabled={pending}
                        onClick={() => {
                            if (confirmFuturePublish) setPublishConfirmOpen(true)
                            else void onPublish()
                        }}
                        size="sm">
                        <CheckIcon aria-hidden="true" />
                        {m.publication_record_published()}
                    </Button>
                ) : null}
            </div>
            {showManualAction && confirmFuturePublish ? (
                <ManualPublishConfirmDialog
                    error={error}
                    open={publishConfirmOpen}
                    onOpenChange={setPublishConfirmOpen}
                    publication={publication}
                    timeZone={timeZone}
                    onConfirm={externalUrl => onPublish(externalUrl)}
                />
            ) : null}
        </div>
    )
}
