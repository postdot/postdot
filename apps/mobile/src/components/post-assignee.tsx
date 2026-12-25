import { useCallback, useState } from 'react'
import { StyleSheet, View } from 'react-native'

import { getProjectMembership, listProjectMembers, setPostAssignee } from '../lib/api'
import { useApp } from '../lib/state'
import { useCachedQuery } from '../lib/use-query'
import { SolarIcon } from './Icon'
import { personPicture } from './primitives/menu-types'
import { MenuRow } from './primitives/MenuRow'

/**
 * Who owns this post, shown and changed on the page of the post: the
 * same assignment the Studio post page offers. Only editors and owners are
 * listed, matching who assignment notifications can reach. Viewers see the
 * current assignee read-only.
 */
export function PostAssignee({
    postId,
    assigneeUserId,
}: {
    readonly postId: string
    readonly assigneeUserId: string | null
}) {
    const { t, theme, client, projectId } = useApp()
    const [current, setCurrent] = useState<string | null>(assigneeUserId)
    const [busy, setBusy] = useState(false)

    const loadMembers = useCallback(
        async (signal: AbortSignal) => {
            if (client === null || projectId === null) return []
            return await listProjectMembers(client, projectId, signal)
        },
        [client, projectId]
    )
    const membersQuery = useCachedQuery(
        client === null || projectId === null ? null : `project-members:${projectId}`,
        loadMembers
    )
    const loadMembership = useCallback(
        async (signal: AbortSignal) => {
            if (client === null || projectId === null) return null
            return await getProjectMembership(client, projectId, signal)
        },
        [client, projectId]
    )
    const membershipQuery = useCachedQuery(
        client === null || projectId === null ? null : `project-membership:${projectId}`,
        loadMembership
    )
    const canWrite =
        membershipQuery.data?.role === 'owner' || membershipQuery.data?.role === 'editor'
    const members = (membersQuery.data ?? []).filter(
        member => member.role === 'owner' || member.role === 'editor'
    )
    const currentName =
        current === null
            ? t('post_assignee_unassigned_label')
            : (members.find(member => member.userId === current)?.name ?? current)

    async function assign(next: string | null) {
        if (client === null || projectId === null || busy) return
        setBusy(true)
        try {
            setCurrent(await setPostAssignee(client, projectId, postId, next))
        } catch {
            setCurrent(assigneeUserId)
        } finally {
            setBusy(false)
        }
    }

    // A solo project has no assignee control: nobody else could own the post.
    if ((membersQuery.data?.length ?? 0) <= 1) return null

    const options = [
        { userId: null, name: t('post_assignee_unassigned_label') },
        ...members.map(({ userId, name }) => ({ userId, name })),
    ]
    return (
        <View
            style={{
                borderBottomWidth: StyleSheet.hairlineWidth,
                borderBottomColor: theme.border,
            }}>
            <MenuRow
                icon={<SolarIcon name="user" color={theme.muted} size={20} />}
                label={t('post_assignee_label')}
                value={currentName}
                disabled={busy || !canWrite}
                groups={[
                    options.map(({ userId, name }) => ({
                        id: userId ?? 'none',
                        label: name,
                        ...(userId === null
                            ? { icon: 'close' as const }
                            : { picture: personPicture({ id: userId, name }) }),
                        selected: current === userId,
                        onPress: () => void assign(userId),
                    })),
                ]}
            />
        </View>
    )
}
