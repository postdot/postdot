import { useCallback, useState } from 'react'
import { Pressable, Text, View } from 'react-native'

import { getProjectMembership, listProjectMembers, setPostAssignee } from '../lib/api'
import { useApp } from '../lib/state'
import { contentTextStyle } from '../lib/text-direction'
import { fontFor } from '../lib/theme'
import { useCachedQuery } from '../lib/use-query'

/**
 * Who owns this post, shown and changed inside the publication sheet: the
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
    const { t, theme, client, projectId, locale } = useApp()
    const [expanded, setExpanded] = useState(false)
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
            setExpanded(false)
        } catch {
            setCurrent(assigneeUserId)
        } finally {
            setBusy(false)
        }
    }

    // A solo project has no assignee control: nobody else could own the post.
    if ((membersQuery.data?.length ?? 0) <= 1) return null

    return (
        <View style={{ marginTop: 20 }}>
            <Pressable
                accessibilityRole="button"
                accessibilityLabel={`${t('post_assignee_label')}: ${currentName}`}
                disabled={!canWrite}
                onPress={() => setExpanded(value => !value)}
                style={{ flexDirection: 'row', alignItems: 'baseline', gap: 8 }}>
                <Text
                    style={{
                        color: theme.ink,
                        fontFamily: fontFor(600, locale),
                        fontSize: 16,
                    }}>
                    {t('post_assignee_label')}
                </Text>
                <Text
                    style={{
                        color: theme.muted,
                        fontSize: 14,
                        ...contentTextStyle(currentName),
                    }}>
                    {currentName}
                </Text>
            </Pressable>
            {canWrite && expanded ? (
                <View style={{ marginTop: 10, gap: 4 }}>
                    <AssigneeOption
                        label={t('post_assignee_unassigned_label')}
                        selected={current === null}
                        busy={busy}
                        onPress={() => void assign(null)}
                    />
                    {members.map(member => (
                        <AssigneeOption
                            key={member.userId}
                            label={member.name}
                            selected={current === member.userId}
                            busy={busy}
                            onPress={() => void assign(member.userId)}
                        />
                    ))}
                </View>
            ) : null}
        </View>
    )
}

function AssigneeOption({
    label,
    selected,
    busy,
    onPress,
}: {
    readonly label: string
    readonly selected: boolean
    readonly busy: boolean
    readonly onPress: () => void
}) {
    const { theme, locale } = useApp()
    return (
        <Pressable
            accessibilityRole="button"
            accessibilityState={{ selected, disabled: busy }}
            disabled={busy}
            onPress={onPress}
            style={{ paddingVertical: 8 }}>
            <Text
                style={{
                    color: selected ? theme.ink : theme.muted,
                    fontFamily: fontFor(selected ? 600 : 400, locale),
                    fontSize: 15,
                    ...contentTextStyle(label),
                }}>
                {label}
            </Text>
        </Pressable>
    )
}
