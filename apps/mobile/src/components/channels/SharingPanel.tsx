import { useState } from 'react'
import { View } from 'react-native'

import { isAuthenticationError } from '../../lib/api'
import { askBefore } from '../../lib/ask'
import {
    attachProject,
    isLastProject,
    readSharing,
    sharingChoices,
    transferManagement,
    withdrawProject,
} from '../../lib/channel-sharing'
import { invalidateProjectQueries, queryKeys } from '../../lib/query-cache'
import { refusalWord } from '../../lib/refusals'
import { useApp } from '../../lib/state'
import { useCachedQuery } from '../../lib/use-query'
import { ChoiceRow } from '../ChoiceRow'
import { GroupedSection } from '../primitives/GroupedSection'
import { placePicture } from '../primitives/menu-types'
import { MenuRow } from '../primitives/MenuRow'
import { showToast } from '../Toast'
import { ErrorBanner, LoadingRow, MutedText } from '../ui'

const PRESENT = 'present'

/** The projects that publish to one channel, checked and unchecked, and the one that manages it. */
export function SharingPanel({
    channel,
    canManage,
    onGone,
}: {
    readonly channel: { readonly id: string; readonly name: string }
    readonly canManage: boolean
    /** The channel left this project, or was archived. */
    readonly onGone: () => void
}) {
    const { say, client, projectId, projects, expireSession } = useApp()
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const query = useCachedQuery(
        client === null || projectId === null
            ? null
            : queryKeys.channelSharing(projectId, channel.id),
        () => readSharing(client!, projectId!, channel.id)
    )
    if (query.data === undefined)
        return query.error === null ? (
            <LoadingRow label={say('channel_share_loading')} />
        ) : (
            <ErrorBanner
                message={say(refusalWord(query.error))}
                onRetry={() => void query.refresh()}
            />
        )

    const { revision: expectedRevision, canShare, management } = query.data.channel
    const workspaceId = projects.find(({ id }) => id === projectId)?.workspaceId ?? null
    const { using, available, managers } = sharingChoices(
        query.data,
        projects.filter(project => project.workspaceId === workspaceId)
    )
    const manager =
        management.kind === 'workspace'
            ? say('channel_share_manager_workspace')
            : management.project === null
              ? say('channel_share_manager_other')
              : say('channel_share_manager_project', { project: management.project.name })

    async function change(
        work: () => Promise<void>,
        /** The other project whose channels change too. */
        other: string,
        onError?: (caught: unknown) => boolean
    ) {
        if (projectId === null || busy) return
        setBusy(true)
        setError(null)
        try {
            await work()
        } catch (caught) {
            if (isAuthenticationError(caught)) void expireSession()
            else if (onError?.(caught) !== true) setError(say(refusalWord(caught)))
        } finally {
            invalidateProjectQueries(projectId)
            invalidateProjectQueries(other)
            setBusy(false)
        }
    }

    function withdraw(target: { readonly projectId: string; readonly name: string }) {
        const leave = async (archive: boolean) => {
            await withdrawProject(
                client!,
                projectId!,
                channel.id,
                { projectId: target.projectId, expectedRevision },
                archive
            )
            if (!archive && target.projectId !== projectId) return
            onGone()
            showToast(
                say('channel_share_withdrawn', { project: target.name, channel: channel.name })
            )
        }
        const archive = (caught: unknown) => {
            if (!isLastProject(caught)) return false
            askBefore(
                {
                    title: say('channel_lifecycle_archive_title'),
                    detail: say('channel_share_withdraw_last', { project: target.name }),
                    yes: say('channel_share_withdraw_archive'),
                    no: say('common_cancel'),
                },
                () => void change(() => leave(true), target.projectId)
            )
            return true
        }
        askBefore(
            {
                title: say('channel_share_withdraw', { project: target.name }),
                detail: say('channel_share_withdraw_consequence'),
                yes: say('common_remove'),
                no: say('common_cancel'),
            },
            () => void change(() => leave(false), target.projectId, archive)
        )
    }

    return (
        <View style={{ gap: 14 }}>
            <MutedText>{say('channel_share_description')}</MutedText>
            {error === null ? null : <ErrorBanner message={error} />}
            {canShare ? null : <MutedText>{say('channel_share_unavailable')}</MutedText>}
            <View>
                {using.map(usage => (
                    <ChoiceRow
                        key={usage.projectId}
                        label={usage.name}
                        checked
                        disabled={busy || !canShare}
                        onPress={() => withdraw(usage)}
                    />
                ))}
                {canShare
                    ? available.map(project => (
                          <ChoiceRow
                              key={project.id}
                              label={project.name}
                              checked={false}
                              disabled={busy}
                              onPress={() =>
                                  void change(
                                      () =>
                                          attachProject(client!, projectId!, channel.id, {
                                              projectId: project.id,
                                              expectedRevision,
                                          }),
                                      project.id
                                  )
                              }
                          />
                      ))
                    : null}
            </View>
            {canShare && available.length === 0 ? (
                <MutedText>{say('channel_share_none_available')}</MutedText>
            ) : null}
            {canManage && managers.length > 0 ? (
                <>
                    <GroupedSection>
                        <MenuRow
                            label={say('channel_transfer_project')}
                            detail={manager}
                            disabled={busy}
                            groups={[
                                [
                                    {
                                        id: PRESENT,
                                        label: manager,
                                        selected: true,
                                    },
                                ],
                                managers.map(project => ({
                                    id: project.projectId,
                                    label: project.name,
                                    picture: placePicture({ ...project, id: project.projectId }),
                                    onPress: () =>
                                        askBefore(
                                            {
                                                destructive: false,
                                                title: say('channel_transfer_confirm'),
                                                detail: say('channel_transfer_consequence', {
                                                    project: project.name,
                                                }),
                                                yes: say('channel_transfer_confirm'),
                                                no: say('common_cancel'),
                                            },
                                            () =>
                                                void change(
                                                    () =>
                                                        transferManagement(
                                                            client!,
                                                            projectId!,
                                                            channel.id,
                                                            {
                                                                projectId: project.projectId,
                                                                expectedRevision,
                                                            }
                                                        ),
                                                    project.projectId
                                                )
                                        ),
                                })),
                            ]}
                        />
                    </GroupedSection>
                    <MutedText>{say('channel_transfer_description')}</MutedText>
                </>
            ) : (
                <MutedText>{manager}</MutedText>
            )}
            {canManage && managers.length === 0 ? (
                <MutedText>{say('channel_managing_project_note')}</MutedText>
            ) : null}
        </View>
    )
}
