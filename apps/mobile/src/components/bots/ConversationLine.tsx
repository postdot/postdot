import {
    assistantReferenceToken,
    displayAssistantReferences,
    splitAssistantMessageParts,
} from '@postdot/core'
import type { Dot, DotCauseKind } from '@postdot/core/bot-conversation'
import * as Clipboard from 'expo-clipboard'
import { useRouter } from 'expo-router'
import { memo, type ReactNode } from 'react'
import { Pressable, Text, View } from 'react-native'

import { actionName } from '../../lib/assistant-actions'
import type { BotRow } from '../../lib/bots'
import { formatDateTime } from '../../lib/dates'
import { editImage } from '../../lib/image-editing'
import { useApp } from '../../lib/state'
import { contentTextStyle } from '../../lib/text-direction'
import { fontFor, RADIUS } from '../../lib/theme'
import { AssistantBlocks } from '../assistant-blocks'
import { Markdown } from '../assistant/Markdown'
import { SourcePages } from '../assistant/SourcePages'
import { SolarIcon, type IconName } from '../Icon'
import { Menu } from '../primitives/Menu'
import type { MenuItem } from '../primitives/menu-types'
import { showToast } from '../Toast'
import { FoundText } from './FoundText'
import { LibraryPictures } from './LibraryPictures'

const CAUSES: Readonly<Record<DotCauseKind, IconName>> = {
    wake: 'clock',
    reminder: 'clock',
    comment: 'chatRound',
    published: 'calendarCheck',
    failed: 'alert',
    results: 'chart',
    article: 'rss',
    source: 'document',
    card_failed: 'alert',
}

/** A quiet line with its small picture: why it speaks, what it kept, what waits to leave. */
export function Aside({ icon, children }: { readonly icon: IconName; readonly children: string }) {
    const { theme, locale } = useApp()
    return (
        <View style={{ flexDirection: 'row', gap: 7, maxWidth: '100%' }}>
            <View style={{ height: 19, justifyContent: 'center' }}>
                <SolarIcon name={icon} color={theme.muted} size={15} />
            </View>
            <Text
                numberOfLines={4}
                style={{
                    flexShrink: 1,
                    color: theme.muted,
                    fontFamily: fontFor(400, locale),
                    fontSize: 13,
                    lineHeight: 19,
                    ...contentTextStyle(children),
                }}>
                {children}
            </Text>
        </View>
    )
}

/** What the person wrote, with the pictures they sent above their words. */
export function OwnWords({ message }: { readonly message: string }) {
    const { theme, locale } = useApp()
    const parts = splitAssistantMessageParts(message)
    const pictures = parts.flatMap(part =>
        part.type === 'reference' && part.reference.kind === 'media' ? [part.reference] : []
    )
    const text = displayAssistantReferences(
        parts
            .map(part =>
                part.type === 'text'
                    ? part.text
                    : part.reference.kind === 'media'
                      ? ''
                      : assistantReferenceToken(part.reference)
            )
            .join('')
    ).trim()
    return (
        <View style={{ alignItems: 'flex-end', gap: 6 }}>
            {pictures.length === 0 ? null : (
                <View style={{ width: pictures.length === 1 ? 200 : 260, maxWidth: '100%' }}>
                    <LibraryPictures
                        projectId={pictures[0]!.projectId}
                        ids={pictures.map(({ id }) => id)}
                    />
                </View>
            )}
            {text === '' ? null : (
                <View
                    style={{
                        paddingHorizontal: 14,
                        paddingVertical: 10,
                        borderRadius: RADIUS,
                        borderCurve: 'continuous',
                        backgroundColor: theme.recessed,
                    }}>
                    <Text
                        style={{
                            color: theme.ink,
                            fontFamily: fontFor(400, locale),
                            fontSize: 16,
                            lineHeight: 23,
                            ...contentTextStyle(text),
                        }}>
                        <FoundText text={text} />
                    </Text>
                </View>
            )}
        </View>
    )
}

/** Held, a message opens what can be done with it, under the finger. */
export function HeldMessage({
    label,
    time,
    text,
    more,
    children,
}: {
    readonly label: string
    readonly time: string
    readonly text: string
    readonly more: MenuItem
    readonly children: ReactNode
}) {
    const { say } = useApp()
    return (
        <Menu
            hold
            label={`${label}, ${time}. ${text}`}
            groups={[
                [
                    { id: 'time', label: time, heading: true },
                    {
                        id: 'copy',
                        icon: 'copy',
                        label: say('common_copy'),
                        onPress: () =>
                            void Clipboard.setStringAsync(text).then(() =>
                                showToast(say('two_factor_copied'))
                            ),
                    },
                    more,
                ],
            ]}>
            {children}
        </Menu>
    )
}

/** One line of the conversation, with its day and why it was said. */
export const ConversationLine = memo(function ConversationLine({
    row,
    bot,
    marked,
    unread = false,
    card,
    onErase,
}: {
    readonly row: BotRow
    readonly bot: Pick<Dot, 'id' | 'name'>
    /** Just reached from a source or a notification. */
    readonly marked: boolean
    /** The first line they had not read when they came in. */
    readonly unread?: boolean
    readonly card: ReactNode
    readonly onErase: (lineId: number) => void
}) {
    const { say, theme, locale, projectId, openPublication } = useApp()
    const router = useRouter()
    const { line, day, cause, silent, projectName } = row
    const quiet = {
        color: theme.muted,
        fontFamily: fontFor(400, locale),
        fontSize: 13,
        lineHeight: 19,
    }
    const mine = line.author === 'person'
    const text = displayAssistantReferences(line.text)

    let content: ReactNode
    if (line.block) {
        const { block } = line
        content = (
            <View style={{ gap: 4, maxWidth: 520 }}>
                {projectName === null || block.kind === 'bot' ? null : (
                    <Text numberOfLines={1} style={{ ...quiet, ...contentTextStyle(projectName) }}>
                        {projectName}
                    </Text>
                )}
                <AssistantBlocks
                    blocks={[block]}
                    place={row.place}
                    onOpenPublication={openPublication}
                    onOpenPost={
                        block.kind === 'post-preview'
                            ? project => openPublication(project, block.publicationId)
                            : undefined
                    }
                    onOpenPerformance={() => router.push('/performance')}
                    onOpenDesign={
                        // The editor opens what the project on the phone holds.
                        block.kind === 'image-design' && block.projectId === projectId
                            ? designId =>
                                  void editImage({
                                      kind: 'design',
                                      designId,
                                      asCopy: false,
                                      conversationId: null,
                                  })
                            : null
                    }
                />
            </View>
        )
    } else if (line.kind === 'did') {
        const action = actionName(line.text, say)
        content = <Text style={quiet}>{line.about ? `${action}: ${line.about}` : action}</Text>
    } else if (line.kind === 'notice') {
        content = <Text style={{ ...quiet, fontSize: 14, lineHeight: 21 }}>{line.text}</Text>
    } else if (line.kind === 'card') content = card
    else
        content = (
            <View
                style={{
                    alignSelf: mine ? 'flex-end' : 'stretch',
                    maxWidth: mine ? '86%' : '100%',
                }}>
                <HeldMessage
                    label={mine ? say('dot_message_menu_label') : bot.name}
                    time={formatDateTime(locale, line.saidAt)}
                    text={text}
                    more={{
                        id: 'erase',
                        icon: 'trash',
                        destructive: true,
                        label: say('common_clear'),
                        onPress: () => onErase(line.id),
                    }}>
                    {mine ? (
                        <OwnWords message={line.text} />
                    ) : (
                        <Markdown text={text} selectable={false} pages={line.pages} />
                    )}
                </HeldMessage>
            </View>
        )

    return (
        <View
            style={{
                gap: 8,
                marginHorizontal: -8,
                paddingHorizontal: 8,
                paddingVertical: 7,
                borderRadius: RADIUS,
                backgroundColor: marked ? theme.selected : 'transparent',
            }}>
            {day === null ? null : (
                <Text
                    accessibilityRole="header"
                    style={{
                        ...quiet,
                        paddingTop: 14,
                        paddingBottom: 2,
                        fontFamily: fontFor(500, locale),
                    }}>
                    {day}
                </Text>
            )}
            {unread ? (
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                    <View style={{ flex: 1, height: 1, backgroundColor: theme.border }} />
                    <Text
                        style={{ ...quiet, color: theme.accent, fontFamily: fontFor(500, locale) }}>
                        {say('dot_unread_label')}
                    </Text>
                    <View style={{ flex: 1, height: 1, backgroundColor: theme.border }} />
                </View>
            ) : null}
            {cause === null ? null : <Aside icon={CAUSES[line.cause!.kind]}>{cause}</Aside>}
            {content}
            {line.pages === undefined ? null : <SourcePages pages={line.pages} />}
            {silent && line.kept ? (
                <Pressable
                    accessibilityRole="link"
                    hitSlop={8}
                    onPress={() =>
                        router.push({
                            pathname: '/bots/[botId]/about',
                            params: { botId: bot.id, section: 'dot_memory_title' },
                        })
                    }
                    style={({ pressed }) => ({
                        alignSelf: 'flex-end',
                        maxWidth: '86%',
                        opacity: pressed ? 0.6 : 1,
                    })}>
                    <Aside icon="bookmark">
                        {say('dot_kept_label', { what: line.kept.join(' ') })}
                    </Aside>
                </Pressable>
            ) : null}
        </View>
    )
})
