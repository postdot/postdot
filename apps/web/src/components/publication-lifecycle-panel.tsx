import { Button, buttonVariants } from '@postdot/ui/components/button'
import { CheckIcon } from '@solar-icons/react/linear/check'
import { RestartIcon } from '@solar-icons/react/linear/restart'
import { TrashBinMinimalisticIcon } from '@solar-icons/react/linear/trash-bin-minimalistic'
import { Link } from '@tanstack/react-router'
import type { ReactNode } from 'react'

import { formatSchedule, PublicationStatus } from '@/components/dashboard-publication-parts'
import type { Publication, PublisherConnection } from '@/lib/api'
import { useLanguage } from '@/lib/i18n'
import { canRecordManualPublication, isManualPublicationDue } from '@/lib/publication-lifecycle'
import * as m from '@/paraglide/messages.js'

const REMOTE_REMOVAL_STALE_AFTER_MS = 2 * 60_000

export function PublicationLifecyclePanel({
    cancelDisabled = false,
    connection,
    readOnly = false,
    onCancel,
    onPublish,
    onRemoveRemote,
    onRetry,
    onUndoPublish,
    otherActions,
    pending = false,
    publication,
    remoteRemovalDisabled = false,
    remoteRemovalPlatform,
    remoteRemovalUnavailable,
    remoteRemovalUnpublish = false,
    remoteRemovalRetraction = false,
    retryDisabled = false,
    timeZone,
}: {
    readonly cancelDisabled?: boolean
    readonly connection?: PublisherConnection | null
    readonly readOnly?: boolean
    readonly onCancel?: () => void
    readonly onPublish?: () => Promise<boolean>
    readonly onRemoveRemote?: () => void
    readonly onRetry?: () => void | Promise<unknown>
    readonly onUndoPublish?: () => void
    /** Quiet actions on this publication (moving it), placed before cancelling. */
    readonly otherActions?: ReactNode
    readonly pending?: boolean
    readonly publication: Publication
    readonly remoteRemovalDisabled?: boolean
    readonly remoteRemovalPlatform?: string
    readonly remoteRemovalUnavailable?: string
    readonly remoteRemovalUnpublish?: boolean
    readonly remoteRemovalRetraction?: boolean
    readonly retryDisabled?: boolean
    readonly timeZone: string
}) {
    const { locale } = useLanguage()
    const due = isManualPublicationDue(publication)
    const showManualAction = canRecordManualPublication(publication) && onPublish !== undefined
    const showCancelAction = publication.state === 'scheduled' && onCancel !== undefined
    const showUndoPublishAction =
        publication.state === 'published' &&
        publication.deliveryMode === 'manual' &&
        !readOnly &&
        onUndoPublish !== undefined
    const showRetryAction =
        publication.state === 'failed' &&
        publication.deliveryMode === 'automatic' &&
        onRetry !== undefined
    const remoteRemoval = publication.remoteRemoval ?? null
    // A claim outlives its lease only when the server stopped mid-removal; the next attempt
    // recovers it, so an old running state offers the action again.
    const remoteRemovalRunning =
        remoteRemoval?.state === 'running' &&
        remoteRemoval.requestedAt !== null &&
        Date.now() - remoteRemoval.requestedAt < REMOTE_REMOVAL_STALE_AFTER_MS
    const showRemoveRemoteAction =
        publication.state === 'published' &&
        remoteRemoval?.state !== 'removed' &&
        !remoteRemovalRunning &&
        remoteRemovalPlatform !== undefined &&
        onRemoveRemote !== undefined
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
    const hasAction =
        showManualAction ||
        showRetryAction ||
        showCancelAction ||
        showUndoPublishAction ||
        showRemoveRemoteAction ||
        showRemoteReconnect ||
        needsConnection ||
        Boolean(otherActions)

    return (
        <>
            <div
                data-publication-lifecycle="true"
                className={
                    hasAction
                        ? 'mb-5 flex flex-col items-stretch gap-3 rounded-lg border border-border bg-surface-raised px-4 py-3 page-sm:flex-row page-sm:items-center page-sm:justify-between'
                        : 'mb-5 flex flex-wrap items-center gap-3'
                }>
                <div className="min-w-0 flex-1">
                    <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
                        <PublicationStatus due={due} state={publication.state} />
                        {/* D9: published work shows when it went out, not when it was planned. */}
                        {(publication.state === 'published' && publication.publishedAt !== null
                            ? publication.publishedAt
                            : publication.scheduledAt) !== null ? (
                            <span className="text-xs text-muted-foreground">
                                {formatSchedule(
                                    publication.state === 'published' &&
                                        publication.publishedAt !== null
                                        ? publication.publishedAt
                                        : publication.scheduledAt,
                                    timeZone,
                                    locale
                                )}
                            </span>
                        ) : null}
                    </div>
                    {needsConnection ? (
                        <p
                            data-publication-connection-issue
                            className="mt-1.5 text-sm text-state-attention">
                            {connection === null
                                ? m.publication_connection_missing()
                                : connection?.state === 'revoked'
                                  ? m.publication_connection_revoked()
                                  : m.publication_connection_reconnect()}
                        </p>
                    ) : null}
                    {publication.state === 'failed' && publication.errorMessage ? (
                        <p
                            className="mt-1.5 max-w-2xl break-words text-xs text-state-failed"
                            data-publication-error="true">
                            {publication.errorMessage}
                        </p>
                    ) : null}
                    {publication.state === 'published' && remoteRemoval?.state === 'removed' ? (
                        <p
                            className="mt-1.5 max-w-2xl text-xs text-muted-foreground"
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
                                              date: formatSchedule(
                                                  remoteRemoval.removedAt,
                                                  timeZone,
                                                  locale
                                              ),
                                          })
                                        : m.publication_remote_removal_removed_at({
                                              platform: remoteRemovalPlatform,
                                              date: formatSchedule(
                                                  remoteRemoval.removedAt,
                                                  timeZone,
                                                  locale
                                              ),
                                          })
                                    : m.publication_remote_removal_removed_status({
                                          platform: remoteRemovalPlatform ?? '',
                                      })}
                        </p>
                    ) : null}
                    {publication.state === 'published' && remoteRemoval?.state === 'ambiguous' ? (
                        <p
                            className="mt-1.5 max-w-2xl break-words text-xs text-state-attention"
                            data-publication-remote-removal-ambiguous="true">
                            {remoteRemovalUnpublish
                                ? m.publication_remote_removal_dev_ambiguous()
                                : remoteRemovalRetraction
                                  ? m.publication_remote_removal_custom_ambiguous()
                                  : m.publication_remote_removal_ambiguous({
                                        platform: remoteRemovalPlatform ?? '',
                                    })}
                        </p>
                    ) : null}
                    {publication.state === 'published' && remoteRemovalRunning ? (
                        <p
                            className="mt-1.5 max-w-2xl text-xs text-muted-foreground"
                            data-publication-remote-removal-running="true">
                            {remoteRemovalUnpublish
                                ? m.publication_remote_removal_dev_pending()
                                : remoteRemovalRetraction
                                  ? m.publication_remote_removal_custom_pending()
                                  : m.publication_remote_removal_removing({
                                        platform: remoteRemovalPlatform ?? '',
                                    })}
                        </p>
                    ) : null}
                    {remoteRemovalUnavailable ? (
                        <p
                            id={`remote-removal-limit-${publication.id}`}
                            className="mt-1.5 max-w-2xl text-xs text-muted-foreground">
                            {remoteRemovalUnavailable}
                        </p>
                    ) : null}
                    {publication.state === 'published' &&
                    remoteRemoval?.state === 'failed' &&
                    !(
                        remoteRemovalUnavailable &&
                        remoteRemoval.errorCode === 'removal_window_expired'
                    ) ? (
                        <p
                            className="mt-1.5 max-w-2xl break-words text-xs text-state-failed"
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
                    ) : null}
                </div>
                {hasAction ? (
                    <div className="flex flex-wrap items-center gap-2 page-sm:justify-end">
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
                        {showRetryAction ? (
                            <Button
                                data-publication-action="retry"
                                variant={needsConnection ? 'secondary' : 'default'}
                                disabled={pending || retryDisabled}
                                onClick={onRetry}
                                size="sm">
                                <RestartIcon aria-hidden="true" />
                                {m.publication_retry_delivery()}
                            </Button>
                        ) : null}
                        {showManualAction ? (
                            <Button
                                data-publication-action="record-published"
                                disabled={pending}
                                onClick={() => void onPublish()}
                                size="sm">
                                <CheckIcon aria-hidden="true" />
                                {m.publication_record_published()}
                            </Button>
                        ) : null}
                        {showUndoPublishAction ? (
                            <Button
                                data-publication-action="undo-publish"
                                disabled={pending}
                                onClick={onUndoPublish}
                                size="sm"
                                variant="ghost">
                                <RestartIcon aria-hidden="true" />
                                {m.publication_undo_publish()}
                            </Button>
                        ) : null}
                        {otherActions}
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
                        {showRemoveRemoteAction ? (
                            <Button
                                data-publication-action="remove-remote"
                                disabled={
                                    pending ||
                                    remoteRemovalDisabled ||
                                    Boolean(remoteRemovalUnavailable)
                                }
                                aria-describedby={
                                    remoteRemovalUnavailable
                                        ? `remote-removal-limit-${publication.id}`
                                        : undefined
                                }
                                onClick={onRemoveRemote}
                                size="sm"
                                className="text-state-failed hover:bg-destructive/10 hover:text-state-failed"
                                variant="ghost">
                                <TrashBinMinimalisticIcon aria-hidden="true" />
                                {remoteRemovalUnpublish
                                    ? m.publication_remote_removal_dev_action()
                                    : remoteRemovalRetraction
                                      ? m.publication_remote_removal_custom_action()
                                      : remoteRemoval?.state === 'ambiguous' ||
                                          remoteRemoval?.state === 'running'
                                        ? m.publication_remote_removal_retry_action({
                                              platform: remoteRemovalPlatform,
                                          })
                                        : m.publication_remote_removal_action({
                                              platform: remoteRemovalPlatform,
                                          })}
                            </Button>
                        ) : null}
                        {showCancelAction ? (
                            <Button
                                data-publication-action="cancel"
                                disabled={pending || cancelDisabled}
                                onClick={onCancel}
                                size="sm"
                                // D4 / ADR-103 §5: a destructive action is never the most prominent.
                                className="text-state-failed hover:bg-destructive/10 hover:text-state-failed"
                                variant="ghost">
                                <TrashBinMinimalisticIcon aria-hidden="true" />
                                {m.publication_cancel_submit()}
                            </Button>
                        ) : null}
                    </div>
                ) : null}
            </div>
        </>
    )
}
