import { sharedAssistantMaxProjects } from '@postdot/core'
import { useState, type ReactNode } from 'react'
import { Pressable, ScrollView, Text, View } from 'react-native'

import { listChannels } from '../../lib/api'
import type { SharedConversationScope } from '../../lib/assistant'
import { sameScope, scopeName, scopeWords } from '../../lib/conversation-scope'
import { queryKeys } from '../../lib/query-cache'
import { useApp } from '../../lib/state'
import { contentTextStyle } from '../../lib/text-direction'
import { fontFor } from '../../lib/theme'
import { useCachedQuery } from '../../lib/use-query'
import { ActionButton } from '../primitives/ActionButton'
import { BottomSheet } from '../primitives/BottomSheet'
import { placePicture, channelPicture, type MenuItem } from '../primitives/menu-types'
import { CheckMark } from '../queue/CheckMark'
import { MutedText } from '../ui'

/** A scope others can read. */
export type OpenScope = Exclude<SharedConversationScope, { kind: 'private' }>

/** Names a scope with the project's own channels. */
export function useScopeName(): (scope: SharedConversationScope) => string {
    const { say, client, projectId, projects } = useApp()
    const channels = useCachedQuery(
        client === null || projectId === null ? null : queryKeys.channels(projectId),
        signal => listChannels(client!, projectId!, signal)
    ).data
    return scope => scopeName(scope, projects, channels ?? [], say)
}

/**
 * Who reads a shared conversation, as choices of a menu: the project, one of
 * its channels, or several projects, which are ticked in a sheet.
 */
export function useScopeChoice({
    projectId,
    current,
    submit,
    onChoose,
}: {
    readonly projectId: string | null
    /** Null while the conversation has not begun. */
    readonly current: SharedConversationScope | null
    readonly submit: string
    readonly onChoose: (scope: OpenScope) => void
}): { readonly items: readonly MenuItem[]; readonly sheet: ReactNode } {
    const { say, client, projects, theme, locale } = useApp()
    const [ticked, setTicked] = useState<readonly string[] | null>(null)
    const channels = useCachedQuery(
        client === null || projectId === null ? null : queryKeys.channels(projectId),
        signal => listChannels(client!, projectId!, signal)
    ).data
    const choices = (): readonly MenuItem[] => {
        if (projectId === null) return []
        const chosen = (scope: OpenScope) => current !== null && sameScope(current, scope)
        const project: OpenScope = { kind: 'project', projectId }
        const own = projects.find(({ id }) => id === projectId)
        const active = (channels ?? []).filter(({ state }) => state === 'active')
        return [
            {
                id: 'scope-project',
                ...(own === undefined
                    ? { icon: 'folder' as const, label: say(scopeWords.project.name) }
                    : { picture: placePicture(own), label: own.name }),
                selected: chosen(project),
                onPress: () => onChoose(project),
            },
            ...(active.length === 0
                ? []
                : [
                      {
                          id: 'scope-channel',
                          icon: 'plug' as const,
                          label: say(scopeWords.channel.name),
                          items: active.map(channel => {
                              const scope: OpenScope = {
                                  kind: 'channel',
                                  projectId,
                                  channelId: channel.id,
                              }
                              return {
                                  id: `scope-channel-${channel.id}`,
                                  label: channel.name,
                                  picture: channelPicture(channel),
                                  selected: chosen(scope),
                                  onPress: () => onChoose(scope),
                              }
                          }),
                      },
                  ]),
            ...(projects.length < 2
                ? []
                : [
                      {
                          id: 'scope-projects',
                          icon: 'layers' as const,
                          label: say(scopeWords.cross_project.name),
                          selected: current?.kind === 'cross_project',
                          onPress: () =>
                              setTicked(
                                  current?.kind === 'cross_project'
                                      ? current.projectIds
                                      : [projectId]
                              ),
                      },
                  ]),
        ]
    }

    const count = ticked?.length ?? 0
    const sheet = (
        <BottomSheet
            visible={ticked !== null}
            onClose={() => setTicked(null)}
            title={say(scopeWords.cross_project.name)}>
            <MutedText>
                {count < 2
                    ? say('shared_select_two_projects')
                    : say(scopeWords.cross_project.readers)}
            </MutedText>
            <ScrollView style={{ maxHeight: 360 }}>
                {projects.map(({ id, name }) => {
                    const on = ticked?.includes(id) === true
                    const full = !on && count >= sharedAssistantMaxProjects
                    return (
                        <Pressable
                            key={id}
                            accessibilityRole="checkbox"
                            accessibilityLabel={name}
                            accessibilityState={{ checked: on, disabled: full }}
                            disabled={full}
                            onPress={() =>
                                setTicked(before =>
                                    before === null
                                        ? null
                                        : on
                                          ? before.filter(one => one !== id)
                                          : [...before, id]
                                )
                            }
                            style={({ pressed }) => ({
                                flexDirection: 'row',
                                alignItems: 'center',
                                gap: 12,
                                minHeight: 48,
                                opacity: full ? 0.45 : pressed ? 0.7 : 1,
                            })}>
                            <CheckMark state={on ? 'all' : 'none'} />
                            <Text
                                numberOfLines={1}
                                style={{
                                    flex: 1,
                                    color: theme.ink,
                                    fontFamily: fontFor(500, locale),
                                    fontSize: 15,
                                    ...contentTextStyle(name),
                                }}>
                                {name}
                            </Text>
                        </Pressable>
                    )
                })}
            </ScrollView>
            <View>
                <ActionButton
                    label={submit}
                    disabled={count < 2}
                    onPress={() => {
                        if (ticked === null) return
                        setTicked(null)
                        onChoose({ kind: 'cross_project', projectIds: ticked })
                    }}
                />
            </View>
        </BottomSheet>
    )
    return { items: choices(), sheet }
}
