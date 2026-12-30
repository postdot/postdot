import type { PermissionNote } from '@postdot/core/assistant-permissions'
import { useRouter } from 'expo-router'
import { useState } from 'react'
import { Pressable, Text, View } from 'react-native'

import {
    changePermissions,
    permissionNoteText,
    readPermissions,
} from '../../lib/assistant-permissions'
import { queryCache, queryKeys } from '../../lib/query-cache'
import { useApp } from '../../lib/state'
import { fontFor } from '../../lib/theme'
import { useCachedQuery } from '../../lib/use-query'

/** Under an action: what now goes without asking, or that this one just did. */
export function PermissionLine({ note }: { readonly note: PermissionNote }) {
    const { say, t, theme, locale, connection: server } = useApp()
    const router = useRouter()
    const { family, project } = note
    const [pending, setPending] = useState(false)
    const [failed, setFailed] = useState(false)
    const key = queryKeys.assistantPermissions(project.id)
    const saved = useCachedQuery(server === null || note.kind === 'used' ? null : key, () =>
        readPermissions(server!, project.id)
    )
    const now = saved.data?.families.find(line => line.family === family)
    // Taken back since, here or on the page.
    const withdrawn = now?.choice === 'ask'

    async function undo() {
        if (server === null || pending) return
        setPending(true)
        setFailed(false)
        try {
            queryCache.set(
                key,
                await changePermissions(server, project.id, { family, choice: note.before ?? null })
            )
        } catch {
            setFailed(true)
        } finally {
            setPending(false)
        }
    }

    const action =
        note.kind === 'used'
            ? {
                  label: say('permission_manage_button'),
                  press: () =>
                      router.push({
                          pathname: '/assistant/permissions',
                          params: { projectId: project.id },
                      }),
              }
            : withdrawn || now === undefined
              ? null
              : { label: say('common_undo'), press: () => void undo() }
    return (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            <Text
                accessibilityLiveRegion="polite"
                style={{
                    flex: 1,
                    color: failed ? theme.danger : theme.muted,
                    fontFamily: fontFor(400, locale),
                    fontSize: 13,
                    lineHeight: 18,
                }}>
                {failed
                    ? t('pub_action_failed')
                    : withdrawn
                      ? say('permission_withdrawn')
                      : permissionNoteText(note, say)}
            </Text>
            {action === null ? null : (
                <Pressable
                    accessibilityRole="button"
                    disabled={pending}
                    onPress={action.press}
                    hitSlop={8}
                    style={({ pressed }) => ({
                        minHeight: 32,
                        justifyContent: 'center',
                        opacity: pressed || pending ? 0.5 : 1,
                    })}>
                    <Text
                        style={{
                            color: theme.ink,
                            fontFamily: fontFor(500, locale),
                            fontSize: 13,
                        }}>
                        {action.label}
                    </Text>
                </Pressable>
            )}
        </View>
    )
}
