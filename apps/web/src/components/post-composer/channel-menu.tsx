import { DropdownMenuItem } from '@postdot/ui/components/dropdown-menu'
import { toast } from '@postdot/ui/components/toast'
import { DownloadMinimalisticIcon } from '@solar-icons/react/linear/download-minimalistic'
import { ForbiddenIcon } from '@solar-icons/react/linear/forbidden'
import { PenIcon } from '@solar-icons/react/linear/pen'
import { ShareIcon } from '@solar-icons/react/linear/share'
import { TransferHorizontalIcon } from '@solar-icons/react/linear/transfer-horizontal'
import { UndoLeftIcon } from '@solar-icons/react/linear/undo-left'
import { useState } from 'react'

import { PublicationRowMenu } from '@/components/dashboard-publication-parts'
import { PublicationCancellationDialog } from '@/components/publication-cancellation-dialog'
import { PublicationRemoteEditDialog } from '@/components/publication-remote-edit-dialog'
import {
    RemoteRemovalMenuItem,
    usePublicationRemoteRemoval,
} from '@/components/publication-remote-removal-dialog'
import {
    ApiError,
    api,
    formatApiError,
    type PublicationEditorState,
    type PublicationSummary,
} from '@/lib/api'
import { useProjectDashboard } from '@/lib/dashboard-context'
import { canShareFiles, downloadFile, fetchAsFile } from '@/lib/manual-publication-media'
import { formatMessageNumber } from '@/lib/message-number'
import { useProjectPostPolicy } from '@/lib/project-publication-actions'
import { useProjectPublicationActions } from '@/lib/project-publication-actions'
import { getTargetPreviewBody, getTargetPreviewTitle } from '@/lib/publication-preview'
import { getTargetMediaSelections } from '@/lib/target-media'
import * as m from '@/paraglide/messages.js'
import { providerForProfile } from '@/providers/registry'

import { usePublicationEngagement } from './publication-engagement'
import { PublicationPinDialog } from './publication-pin-dialog'
import { useMediaReferences } from './use-media-references'
import { usePublicationPin } from './use-publication-pin'

/**
 * Everything one channel of a post can do besides being edited, in the channel's own menu
 * (UX-774): edit, pin, like or repost on the platform, reset to the post text, change channel,
 * the media of a channel published by hand, cancel, "not published after all" and deleting on
 * the platform. An action the platform refuses stays listed, disabled, with its reason. The
 * page itself keeps only the next action in view.
 */
export function ChannelMenu({
    blocked,
    content,
    customized,
    disabled,
    editor,
    getAccessEpoch,
    locked,
    onAccessRefused,
    onDeleteDraft,
    onDuplicateDraft,
    onMove,
    onRefresh,
    onResetText,
    pending,
    publication,
}: {
    readonly blocked: boolean
    readonly content: Readonly<Record<string, unknown>>
    readonly customized: boolean
    readonly disabled: boolean
    readonly editor: PublicationEditorState
    readonly getAccessEpoch: () => number
    readonly locked: boolean
    readonly onAccessRefused: () => void
    readonly onDeleteDraft?: (publication: PublicationSummary) => void
    readonly onDuplicateDraft?: (publicationId: string) => void
    readonly onMove?: () => void
    readonly onRefresh: () => Promise<unknown>
    readonly onResetText?: () => void
    readonly pending: boolean
    readonly publication: PublicationSummary
}) {
    const { project } = useProjectDashboard()
    const actions = useProjectPublicationActions()
    const policy = useProjectPostPolicy(project.id, !blocked)
    const [cancelOpen, setCancelOpen] = useState(false)
    const state = editor.publication.state
    const manual = editor.publication.deliveryMode === 'manual'
    const remoteRemoval = usePublicationRemoteRemoval({
        editor,
        enabled: !blocked && (policy.data?.permissions.canRemovePublishedPosts ?? false),
        getAccessEpoch,
        onRefresh,
        onAccessRefused,
    })
    const media = useManualMedia(editor, content, locked, manual && !blocked)
    const shareable = manual && canShareFiles() && media.length > 0
    const [editOpen, setEditOpen] = useState(false)

    // What the published post can still do on its platform: edit, pin, like and repost.
    const published = state === 'published' && editor.publication.remoteRemoval?.state !== 'removed'
    const platformProvider = providerForProfile(
        (editor.selectedTargetProfile ?? editor.profile).profile
    )
    const platform = platformProvider?.name ?? m.publication_pin_platform_fallback()
    const thread = (editor.threadMessages?.length ?? 0) > 1
    const onPlatform = published && !blocked && !manual
    const once = platformProvider?.remoteEditOnce
    const editedOnce =
        once !== undefined &&
        (editor.remoteEditContent != null ||
            Date.now() >= (editor.publication.publishedAt ?? 0) + once.withinMs)
    const editUnavailable = !published
        ? undefined
        : manual
          ? m.publication_edit_manual()
          : platformProvider?.supportsRemoteEdit
            ? editedOnce
                ? platformProvider.remoteEditOnce!.closed()
                : platformProvider.remoteEditUnavailable?.(
                      editor.selectedTarget?.content ?? content
                  )
            : m.publication_edit_unsupported()
    const editOffered = Boolean(editUnavailable) || Boolean(editor.publication.externalId)
    const pin = usePublicationPin({
        projectId: project.id,
        publicationId: editor.publication.id,
        platform,
        visible: onPlatform,
        supported: platformProvider?.supportsRemotePin === true,
        blocked: disabled || remoteRemoval.pending,
        onRefresh,
        onAccessRefused,
        getAccessEpoch,
    })
    const engagement = usePublicationEngagement({
        projectId: project.id,
        publicationId: editor.publication.id,
        platform,
        label: platformProvider?.engagementLabel,
        blocked: disabled || remoteRemoval.pending,
        onRefresh,
        onAccessRefused,
        getAccessEpoch,
    })
    const busy = pin.pending || engagement.pending || remoteRemoval.pending

    async function guarded(action: () => Promise<boolean>) {
        const epoch = getAccessEpoch()
        try {
            const done = await action()
            if (done && epoch === getAccessEpoch()) await onRefresh()
            return done
        } catch (caught) {
            if (caught instanceof ApiError && [403, 404].includes(caught.status)) onAccessRefused()
            toast.add({ title: formatApiError(caught), type: 'error' })
            return false
        }
    }

    async function share() {
        const title = getTargetPreviewTitle(editor.profile.profile, content).trim()
        const text = getTargetPreviewBody(editor.profile.profile, content)
        try {
            const files = await Promise.all(
                media.map(item =>
                    fetchAsFile(
                        api.mediaContentUrl(project.id, item.asset.id),
                        item.asset.originalFilename
                    )
                )
            )
            await navigator.share({
                files,
                ...(text ? { text } : {}),
                ...(title ? { title } : {}),
            })
        } catch (caught) {
            // A share the person cancelled is not a failure worth telling.
            if (caught instanceof DOMException && caught.name === 'AbortError') return
            toast.add({ title: m.manual_kit_failed(), type: 'error' })
        }
    }

    const platformItems =
        published && !blocked && platformProvider
            ? [
                  editOffered ? (
                      <DropdownMenuItem
                          key="edit"
                          data-publication-action="edit-remote"
                          disabled={disabled || busy || Boolean(editUnavailable)}
                          aria-describedby={
                              editUnavailable ? `remote-edit-limit-${publication.id}` : undefined
                          }
                          onClick={() => setEditOpen(true)}
                          className="items-start">
                          <PenIcon aria-hidden="true" className="mt-0.5" />
                          <span className="min-w-0">
                              {m.publication_edit_action({ platform: platformProvider.name })}
                              {editUnavailable ? (
                                  <span
                                      id={`remote-edit-limit-${publication.id}`}
                                      className="block max-w-64 text-xs text-muted-foreground">
                                      {editUnavailable}
                                  </span>
                              ) : null}
                          </span>
                      </DropdownMenuItem>
                  ) : null,
                  ...(onPlatform
                      ? [
                            <DropdownMenuItem
                                key="pin"
                                data-publication-action="pin-remote"
                                disabled={disabled || busy || pin.disabled}
                                onClick={pin.choose}
                                className="flex-col items-start">
                                <span>{pin.label}</span>
                                {pin.reason ? (
                                    <span className="max-w-64 text-xs">{pin.reason}</span>
                                ) : null}
                            </DropdownMenuItem>,
                            ...engagement.items,
                        ]
                      : []),
              ]
            : []
    const items = [
        ...platformItems,
        onResetText && customized && !locked && !blocked ? (
            <DropdownMenuItem
                key="reset"
                data-channel-reset-text
                disabled={disabled}
                onClick={onResetText}>
                <UndoLeftIcon aria-hidden="true" />
                {m.channel_reset_to_post_text()}
            </DropdownMenuItem>
        ) : null,
        onMove ? (
            <DropdownMenuItem key="move" disabled={disabled} onClick={onMove}>
                <TransferHorizontalIcon aria-hidden="true" />
                {m.publication_move_action()}
            </DropdownMenuItem>
        ) : null,
        manual && media.length > 1 ? (
            <DropdownMenuItem
                key="download"
                data-manual-kit-action="download-all"
                onClick={() => {
                    for (const item of media)
                        downloadFile(
                            api.mediaContentUrl(project.id, item.asset.id),
                            item.asset.originalFilename
                        )
                }}>
                <DownloadMinimalisticIcon aria-hidden="true" />
                {m.manual_kit_download_all({ count: formatMessageNumber(media.length) })}
            </DropdownMenuItem>
        ) : null,
        shareable ? (
            <DropdownMenuItem
                key="share"
                data-manual-kit-action="share"
                onClick={() => void share()}>
                <ShareIcon aria-hidden="true" />
                {m.manual_kit_share()}
            </DropdownMenuItem>
        ) : null,
    ].filter(Boolean)
    const dangerItems = [
        state === 'published' && manual && !blocked ? (
            <DropdownMenuItem
                key="undo"
                data-publication-action="undo-publish"
                disabled={disabled}
                onClick={() => void guarded(() => actions.onUndoPublish(editor.publication.id))}>
                <UndoLeftIcon aria-hidden="true" />
                {m.publication_undo_publish()}
            </DropdownMenuItem>
        ) : null,
        state === 'cancelled' && !blocked ? (
            <DropdownMenuItem
                key="restore"
                data-publication-action="restore"
                disabled={disabled}
                onClick={() =>
                    void guarded(() => actions.onRestorePublications([editor.publication.id]))
                }>
                <UndoLeftIcon aria-hidden="true" />
                {m.publication_restore()}
            </DropdownMenuItem>
        ) : null,
        (state === 'scheduled' || state === 'failed') && !blocked ? (
            <DropdownMenuItem
                key="cancel"
                data-publication-action="cancel"
                disabled={disabled}
                onClick={() => setCancelOpen(true)}>
                <ForbiddenIcon aria-hidden="true" />
                {m.publication_cancel_submit()}
            </DropdownMenuItem>
        ) : null,
        remoteRemoval.offered ? (
            <RemoteRemovalMenuItem
                key="remote"
                removal={remoteRemoval}
                disabled={disabled}
                publicationId={publication.id}
            />
        ) : null,
    ].filter(Boolean)

    return (
        <>
            <PublicationRowMenu
                label={m.publication_edit_channel_menu()}
                publication={publication}
                pending={pending || busy}
                onOpenChange={open => {
                    if (!onPlatform) return
                    engagement.setOpened(open)
                    if (open) void pin.check()
                }}
                onDuplicateDraft={onDuplicateDraft}
                onDeleteDraft={onDeleteDraft}
                items={items.length ? items : undefined}
                dangerItems={dangerItems.length ? dangerItems : undefined}
            />
            <PublicationCancellationDialog
                open={cancelOpen}
                onOpenChange={setCancelOpen}
                pending={actions.pending}
                onCancel={async () => {
                    return await guarded(() =>
                        actions.onCancelPublications([editor.publication.id], onRefresh)
                    )
                }}
            />
            {remoteRemoval.dialog}
            {engagement.dialog(remoteRemoval.channelLabel, thread)}
            <PublicationPinDialog pin={pin} channel={remoteRemoval.channelLabel} thread={thread} />
            {editOpen && !editUnavailable && platformProvider ? (
                <PublicationRemoteEditDialog
                    providerId={platformProvider.id}
                    projectId={project.id}
                    publicationId={editor.publication.id}
                    platform={platformProvider.name}
                    channel={remoteRemoval.channelLabel}
                    thread={thread}
                    onClose={() => setEditOpen(false)}
                    onUpdated={onRefresh}
                    onAccessRefused={onAccessRefused}
                />
            ) : null}
        </>
    )
}

function useManualMedia(
    editor: PublicationEditorState,
    content: Readonly<Record<string, unknown>>,
    locked: boolean,
    enabled: boolean
) {
    const profile = locked
        ? (editor.selectedTargetProfile ?? editor.profile).profile
        : editor.profile.profile
    const selections = enabled ? getTargetMediaSelections(profile, { ...content }) : []
    const references = useMediaReferences(
        editor.publication.projectId,
        selections.map(selection => selection.assetId),
        enabled
    )
    return selections.flatMap(selection => {
        const reference = references.find(item => item.asset.id === selection.assetId)
        return reference ? [reference] : []
    })
}
