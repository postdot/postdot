import type { AssistantReference } from '@postdot/core'
import {
    filterSlashCommands,
    type AssistantSlashCommand,
    type AssistantSlashCommandId,
} from '@postdot/core/assistant-commands'
import type { ReactNode } from 'react'
import { useEffect, useState } from 'react'
import { Platform, Pressable, ScrollView, Text, View } from 'react-native'

import { searchPostdot } from '../../lib/api'
import { queryKeys } from '../../lib/query-cache'
import type { SearchResultItem } from '../../lib/search'
import { useApp } from '../../lib/state'
import { studioKey, type StudioMessageKey } from '../../lib/studio-messages'
import { contentTextStyle } from '../../lib/text-direction'
import { fontFor, RADIUS_SHEET, RADIUS_SM } from '../../lib/theme'
import { useCachedQuery } from '../../lib/use-query'
import { SolarIcon, type IconName } from '../Icon'

const COMMANDS: Record<AssistantSlashCommandId, StudioMessageKey> = {
    draft: studioKey('assistant_slash_command_draft_description'),
    idea: studioKey('assistant_slash_command_idea_description'),
    adapt: studioKey('assistant_slash_command_adapt_description'),
    image: studioKey('assistant_slash_command_image_description'),
    queue: studioKey('assistant_slash_command_queue_description'),
    schedule: studioKey('assistant_slash_command_schedule_description'),
    stats: studioKey('assistant_slash_command_stats_description'),
}

const KINDS: Record<AssistantReference['kind'], readonly [IconName, StudioMessageKey]> = {
    post: ['pen', studioKey('assistant_reference_post')],
    publication: ['calendarCheck', studioKey('assistant_reference_publication')],
    channel: ['plug', studioKey('assistant_reference_channel')],
    project: ['layers', studioKey('assistant_reference_project')],
    media: ['gallery', studioKey('assistant_reference_media')],
}

/** What opens over the message field as it is typed: above it, so the keyboard hides none of it. */
function Panel({
    label,
    empty,
    children,
}: {
    readonly label: string
    /** What it says when there is nothing to choose. */
    readonly empty: string | null
    readonly children: ReactNode
}) {
    const { theme, locale } = useApp()
    return (
        <View
            accessibilityLabel={label}
            style={{
                maxHeight: 264,
                marginHorizontal: 12,
                marginBottom: 8,
                padding: 4,
                borderRadius: RADIUS_SHEET,
                borderCurve: 'continuous',
                borderWidth: 1,
                borderColor: theme.border,
                backgroundColor: theme.surface,
            }}>
            {empty === null ? (
                <ScrollView keyboardShouldPersistTaps="always">{children}</ScrollView>
            ) : (
                <Text
                    accessibilityLiveRegion="polite"
                    style={{
                        padding: 12,
                        color: theme.muted,
                        fontFamily: fontFor(400, locale),
                        fontSize: 14,
                    }}>
                    {empty}
                </Text>
            )}
        </View>
    )
}

const rowStyle = (pressed: boolean, fill: string) =>
    ({
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
        minHeight: 46,
        paddingHorizontal: 10,
        paddingVertical: 6,
        borderRadius: RADIUS_SM,
        backgroundColor: pressed ? fill : 'transparent',
    }) as const

/** The commands a `/` offers, found by their letters as in Studio. */
export function CommandPanel({
    query,
    images,
    onChoose,
}: {
    readonly query: string
    /** Making images is a Labs feature. */
    readonly images: boolean
    readonly onChoose: (command: AssistantSlashCommand) => void
}) {
    const { say, theme, locale } = useApp()
    const commands = filterSlashCommands(query, { imageGenerationEnabled: images })
    return (
        <Panel
            label={say('assistant_slash_commands_label')}
            empty={commands.length === 0 ? say('assistant_slash_commands_empty') : null}>
            {commands.map(command => (
                <Pressable
                    key={command.id}
                    accessibilityRole="button"
                    onPress={() => onChoose(command)}
                    style={({ pressed }) => rowStyle(pressed, theme.recessed)}>
                    <Text
                        style={{
                            paddingHorizontal: 7,
                            paddingVertical: 3,
                            borderRadius: 5,
                            overflow: 'hidden',
                            backgroundColor: theme.recessed,
                            color: theme.ink,
                            fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
                            fontSize: 13,
                            writingDirection: 'ltr',
                        }}>
                        /{command.name}
                    </Text>
                    <Text
                        numberOfLines={1}
                        style={{
                            flex: 1,
                            color: theme.muted,
                            fontFamily: fontFor(400, locale),
                            fontSize: 15,
                        }}>
                        {say(COMMANDS[command.id])}
                    </Text>
                </Pressable>
            ))}
        </Panel>
    )
}

/** What an `@` can name: posts, publications, channels, projects and media. */
export function MentionPanel({
    query,
    onChoose,
}: {
    readonly query: string
    readonly onChoose: (reference: AssistantReference) => void
}) {
    const { say, t, theme, locale, client } = useApp()
    const [settled, setSettled] = useState(query)
    useEffect(() => {
        const timer = setTimeout(() => setSettled(query), 180)
        return () => clearTimeout(timer)
    }, [query])
    // The search asks for two letters; with fewer, it gives what is recent.
    const words = settled.padEnd(2)
    const found = useCachedQuery(queryKeys.assistantMentions(words), signal =>
        client === null
            ? Promise.resolve<readonly SearchResultItem[]>([])
            : searchPostdot(client, words, signal)
    )
    const results = found.data ?? []
    // A name can hold spaces. Words that name nothing are the rest of the sentence.
    if (results.length === 0 && /\s/u.test(query)) return null
    return (
        <Panel
            label={say('assistant_references')}
            empty={
                results.length > 0
                    ? null
                    : found.data !== undefined
                      ? say('assistant_references_empty')
                      : found.error === null
                        ? t('common_loading')
                        : say('assistant_history_error')
            }>
            {results.map(result => {
                const [icon, kind] = KINDS[result.kind]
                const title = result.title || result.projectName
                return (
                    <Pressable
                        key={`${result.kind}:${result.projectId}:${result.id}`}
                        accessibilityRole="button"
                        onPress={() =>
                            onChoose({
                                kind: result.kind,
                                projectId: result.projectId,
                                id: result.id,
                                title,
                            })
                        }
                        style={({ pressed }) => rowStyle(pressed, theme.recessed)}>
                        <SolarIcon name={icon} color={theme.muted} size={18} />
                        <View style={{ flex: 1 }}>
                            <Text
                                numberOfLines={1}
                                style={{
                                    color: theme.ink,
                                    fontFamily: fontFor(400, locale),
                                    fontSize: 15,
                                    ...contentTextStyle(title),
                                }}>
                                {title}
                            </Text>
                            {result.kind === 'publication' && result.description !== '' ? (
                                <Text
                                    numberOfLines={1}
                                    style={{
                                        color: theme.muted,
                                        fontFamily: fontFor(400, locale),
                                        fontSize: 13,
                                        ...contentTextStyle(result.description),
                                    }}>
                                    {result.description}
                                </Text>
                            ) : null}
                        </View>
                        <Text
                            style={{
                                color: theme.muted,
                                fontFamily: fontFor(400, locale),
                                fontSize: 13,
                            }}>
                            {say(kind)}
                        </Text>
                    </Pressable>
                )
            })}
        </Panel>
    )
}
