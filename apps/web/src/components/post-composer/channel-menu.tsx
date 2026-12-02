import { DropdownMenuItem } from '@postdot/ui/components/dropdown-menu'
import { toast } from '@postdot/ui/components/toast'
import { DownloadMinimalisticIcon } from '@solar-icons/react/linear/download-minimalistic'
import { ForbiddenCircleIcon } from '@solar-icons/react/linear/forbidden-circle'
import { ShareIcon } from '@solar-icons/react/linear/share'
import { TransferHorizontalIcon } from '@solar-icons/react/linear/transfer-horizontal'
import { TrashBinTrashIcon } from '@solar-icons/react/linear/trash-bin-trash'
import { UndoLeftIcon } from '@solar-icons/react/linear/undo-left'
import { useState } from 'react'

import { PublicationRowMenu } from '@/components/dashboard-publication-parts'
import { PublicationCancellationDialog } from '@/components/publication-cancellation-dialog'
import {
    PublicationRemoteRemovalDialog,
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
import { useProjectPostPolicy } from '@/lib/project-publication-actions'
import { useProjectPublicationActions } from '@/lib/project-publication-actions'
import { getTargetPreviewBody, getTargetPreviewTitle } from '@/lib/publication-preview'
import { getTargetMediaSelections } from '@/lib/target-media'
import * as m from '@/paraglide/messages.js'
import { providerForProfile } from '@/providers/registry'

import { useMediaReferences } from './use-media-references'

const REMOTE_REMOVAL_STALE_AFTER_MS = 2 * 60_000

/**
 * Everything one channel of a post can do besides being edited, in the channel's own menu
 * (UX-772): reset to the post text, change channel, the media of a channel published by hand,
 * cancel, "not published after all" and deleting on the platform. The page itself keeps only
 * the next action in view.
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
    const { connections } = useProjectDashboard()
    const [cancelOpen, setCancelOpen] = useState(false)
    const state = editor.publication.state
    const manual = editor.publication.deliveryMode === 'manual'
    const provider = providerForProfile(editor.profile.profile)
    const remoteRemoval = usePublicationRemoteRemoval({
        publication: editor.publication,
        platformName: provider?.name,
        getAccessEpoch,
        onRefresh,
        onAccessRefused,
    })
    const remote = editor.publication.remoteRemoval ?? null
    const canRemoveOnPlatform =
        !blocked &&
        (policy.data?.permissions.canRemovePublishedPosts ?? false) &&
        state === 'published' &&
        editor.publication.deliveryMode === 'automatic' &&
        provider?.supportsRemoteRemoval === true &&
        remote?.state !== 'removed' &&
        // A claim outlives its lease only when the server stopped mid-removal; the next
        // attempt recovers it.
        !(
            remote?.state === 'running' &&
            remote.requestedAt !== null &&
            Date.now() - remote.requestedAt < REMOTE_REMOVAL_STALE_AFTER_MS
        )
    const media = useManualMedia(editor, content, locked, manual && !blocked)
    const shareable = manual && canShareFiles() && media.length > 0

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
            await navigator.share({ files, ...(text ? { text } : {}), ...(title ? { title } : {}) })
        } catch (caught) {
            // A share the person cancelled is not a failure worth telling.
            if (caught instanceof DOMException && caught.name === 'AbortError') return
            toast.add({ title: m.manual_kit_failed(), type: 'error' })
        }
    }

    const connection = connections.find(item => item.channelId === editor.channel.id)
    const items = [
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
                {m.manual_kit_download_all({ count: media.length })}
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
        state === 'scheduled' && !blocked ? (
            <DropdownMenuItem
                key="cancel"
                data-publication-action="cancel"
                disabled={disabled}
                onClick={() => setCancelOpen(true)}>
                <ForbiddenCircleIcon aria-hidden="true" />
                {m.publication_cancel_submit()}
            </DropdownMenuItem>
        ) : null,
        canRemoveOnPlatform && provider ? (
            <DropdownMenuItem
                key="remote"
                data-publication-action="remove-remote"
                disabled={disabled || remoteRemoval.pending}
                onClick={remoteRemoval.start}
                variant="destructive">
                <TrashBinTrashIcon aria-hidden="true" />
                {remote?.state === 'ambiguous' || remote?.state === 'running'
                    ? m.publication_remote_removal_retry_action({ platform: provider.name })
                    : m.publication_remote_removal_action({ platform: provider.name })}
            </DropdownMenuItem>
        ) : null,
    ].filter(Boolean)

    return (
        <>
            <PublicationRowMenu
                publication={publication}
                pending={pending}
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
                    const cancelled = await guarded(() =>
                        actions.onCancelPublications([editor.publication.id])
                    )
                    if (cancelled) toast.add({ title: m.editor_cancelled(), type: 'success' })
                    return cancelled
                }}
            />
            {provider?.supportsRemoteRemoval ? (
                <PublicationRemoteRemovalDialog
                    open={remoteRemoval.open}
                    onOpenChange={remoteRemoval.changeOpen}
                    pending={remoteRemoval.pending}
                    platformName={provider.name}
                    platformNote={provider.remoteRemovalNote?.()}
                    channelId={editor.channel.id}
                    channelLabel={
                        connection
                            ? `${editor.channel.name} (${provider.accountLabel(connection)})`
                            : editor.channel.name
                    }
                    projectId={project.id}
                    isThread={(editor.threadMessages?.length ?? 0) > 1}
                    error={remoteRemoval.error}
                    requiresReconnect={remoteRemoval.requiresReconnect}
                    onConfirm={remoteRemoval.confirm}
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
