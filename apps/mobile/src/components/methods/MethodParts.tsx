import {
    methodLineMax,
    methodLinesMax,
    methodLinesMin,
    methodNameMax,
    type MethodPortrait,
    type ProjectMethod,
    type ReadingKind,
} from '@postdot/core'
import { useState, type ReactNode } from 'react'
import { Linking, Pressable, Text, View } from 'react-native'

import { askName } from '../../lib/ask'
import { formatDate, formatLocaleNumber, formatMonth } from '../../lib/dates'
import { networkName, type MethodWords } from '../../lib/methods'
import { useApp } from '../../lib/state'
import { studioKey, type StudioMessageKey } from '../../lib/studio-messages'
import { contentTextStyle } from '../../lib/text-direction'
import { fontFor, RADIUS } from '../../lib/theme'
import { actionKey, actionRow } from '../bots/BotProposal'
import { SolarIcon } from '../Icon'
import { ActionButton } from '../primitives/ActionButton'
import { Menu } from '../primitives/Menu'

export function Sheet({
    children,
    quiet = false,
}: {
    readonly children: ReactNode
    readonly quiet?: boolean
}) {
    const { theme } = useApp()
    return (
        <View
            style={{
                gap: 8,
                padding: 14,
                borderRadius: RADIUS,
                borderCurve: 'continuous',
                backgroundColor: quiet ? theme.recessed : theme.surface,
            }}>
            {children}
        </View>
    )
}

export function Words({
    children,
    strong = false,
    muted = false,
    small = false,
}: {
    readonly children: string
    readonly strong?: boolean
    readonly muted?: boolean
    readonly small?: boolean
}) {
    const { theme, locale } = useApp()
    return (
        <Text
            selectable
            style={{
                color: muted ? theme.muted : theme.ink,
                fontFamily: fontFor(strong ? 600 : 400, locale),
                fontSize: small ? 14 : 16,
                lineHeight: small ? 20 : 24,
                ...contentTextStyle(children),
            }}>
            {children}
        </Text>
    )
}

/** What a method says, one order for each line. */
export function MethodLines({
    lines,
    onChange,
}: {
    readonly lines: readonly string[]
    /** What each line opens, when it may be changed. */
    readonly onChange?: (index: number) => ReactNode
}) {
    const { theme, locale } = useApp()
    return (
        <View style={{ gap: 12 }}>
            {lines.map((line, index) => (
                <View key={index} style={{ flexDirection: 'row', gap: 10 }}>
                    <Text
                        style={{
                            minWidth: 16,
                            color: theme.muted,
                            fontFamily: fontFor(400, locale),
                            fontSize: 16,
                            lineHeight: 24,
                        }}>
                        {formatLocaleNumber(locale, index + 1)}
                    </Text>
                    <View style={{ flex: 1 }}>
                        <Words>{line}</Words>
                    </View>
                    {onChange?.(index)}
                </View>
            ))}
        </View>
    )
}

/** The same post without and with a method, one under the other. */
export function MethodPair({
    without,
    using,
    name,
}: {
    readonly without: string
    readonly using: string
    readonly name?: string
}) {
    const { say } = useApp()
    return (
        <View style={{ gap: 8 }}>
            <Sheet quiet>
                <Words strong muted small>
                    {say('method_without_label')}
                </Words>
                <Words muted>{without}</Words>
            </Sheet>
            <Sheet>
                <Words strong small>
                    {name === undefined
                        ? say('method_with_label')
                        : say('method_with_name_label', { name })}
                </Words>
                <Words>{using}</Words>
            </Sheet>
        </View>
    )
}

const kinds: Readonly<Record<ReadingKind, StudioMessageKey>> = {
    video: studioKey('method_kind_video_label'),
    image: studioKey('method_kind_image_label'),
    link: studioKey('method_kind_link_label'),
    quote: studioKey('method_kind_quote_label'),
    text: studioKey('method_kind_text_label'),
}

/** What was counted, as support for what is said above. */
function Figures({ portrait }: { readonly portrait: MethodPortrait }) {
    const { say, theme, locale } = useApp()
    const { posts, from, to, perWeek, silentSince, measure } = portrait.figures
    const compared = portrait.figures.kinds.flatMap(kind =>
        kind.average === null ? [] : [{ ...kind, average: kind.average }]
    )
    const most = Math.max(...compared.map(kind => kind.average), 1)
    const month = (at: number) => {
        const date = new Date(at)
        return formatMonth(locale, date.getFullYear(), date.getMonth())
    }
    return (
        <View style={{ gap: 8 }}>
            <Words muted small>
                {[
                    say('method_posts_count', { count: posts }),
                    ...(from === null || to === null
                        ? []
                        : month(from) === month(to)
                          ? [month(to)]
                          : [say('method_period_label', { from: month(from), to: month(to) })]),
                    ...(perWeek === null
                        ? []
                        : [
                              say('method_rhythm_label', {
                                  number: formatLocaleNumber(locale, perWeek),
                              }),
                          ]),
                ].join(', ')}
            </Words>
            {silentSince === null ? null : (
                <Words small>
                    {say('method_silent_message', {
                        network: networkName(portrait, say),
                        date: formatDate(locale, silentSince),
                    })}
                </Words>
            )}
            {measure === null ? null : compared.length < 2 ? (
                <Words muted small>
                    {say('method_few_message')}
                </Words>
            ) : (
                <>
                    <Words muted small>
                        {say('method_measure_label')}
                    </Words>
                    {compared.map(({ kind, posts: count, average }) => (
                        <View key={kind} accessible style={{ gap: 4 }}>
                            <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 8 }}>
                                <Words small>{say(kinds[kind])}</Words>
                                <View style={{ flex: 1 }}>
                                    <Words muted small>
                                        {say('method_posts_count', { count })}
                                    </Words>
                                </View>
                                <Words strong small>
                                    {formatLocaleNumber(locale, average)}
                                </Words>
                            </View>
                            <View
                                style={{
                                    width: `${Math.max(1, (average / most) * 100)}%`,
                                    height: 6,
                                    borderRadius: RADIUS,
                                    backgroundColor: theme.accent,
                                }}
                            />
                        </View>
                    ))}
                </>
            )}
        </View>
    )
}

/** One account: how it goes about it and sounds, moments that show it, then the figures. */
export function MethodPortraitCard({ portrait }: { readonly portrait: MethodPortrait }) {
    const { say, theme } = useApp()
    const open = (url: string) => void Linking.openURL(url).catch(() => undefined)
    const { url } = portrait
    return (
        <Sheet>
            <Pressable
                accessibilityRole={url === null ? 'text' : 'link'}
                disabled={url === null}
                onPress={() => (url === null ? undefined : open(url))}>
                <Words strong>{portrait.name}</Words>
                <Words muted small>
                    {networkName(portrait, say)}
                </Words>
            </Pressable>
            {[portrait.does, portrait.sounds, portrait.never]
                .filter(text => text !== '')
                .map(text => (
                    <Words key={text}>{text}</Words>
                ))}
            {portrait.moments.map((moment, index) => (
                <Pressable
                    key={index}
                    accessibilityRole={moment.url?.startsWith('https://') ? 'link' : 'text'}
                    disabled={moment.url?.startsWith('https://') !== true}
                    onPress={() => open(moment.url!)}
                    style={{
                        paddingHorizontal: 12,
                        paddingVertical: 8,
                        borderRadius: RADIUS,
                        borderCurve: 'continuous',
                        backgroundColor: theme.recessed,
                    }}>
                    <Words small>{moment.shows}</Words>
                    <Words muted small>
                        {moment.excerpt}
                    </Words>
                </Pressable>
            ))}
            {portrait.unsure === '' ? null : <Words muted>{portrait.unsure}</Words>}
            <Figures portrait={portrait} />
        </Sheet>
    )
}

/** The words of a method, each line changed from its own menu. */
export function MethodEditor({
    method,
    pending,
    saveLabel,
    onSave,
    onCancel,
}: {
    readonly method: Pick<ProjectMethod, 'name' | 'lines'>
    readonly pending: boolean
    readonly saveLabel: string
    readonly onSave: (words: MethodWords) => void
    readonly onCancel: () => void
}) {
    const { say, t, theme } = useApp()
    const [name, setName] = useState(method.name)
    const [lines, setLines] = useState<readonly string[]>(method.lines)
    const ask = (title: string, value: string, maxLength: number, onYes: (text: string) => void) =>
        askName({ title, value, maxLength, yes: say('common_done'), no: t('common_cancel') }, onYes)
    const write = (index: number) =>
        ask(
            say('method_line_label', { number: index + 1 }),
            lines[index] ?? '',
            methodLineMax,
            text =>
                setLines(now =>
                    index === now.length
                        ? [...now, text]
                        : now.map((line, position) => (position === index ? text : line))
                )
        )
    return (
        <View style={{ gap: 10 }}>
            <Sheet>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                    <View style={{ flex: 1 }}>
                        <Words strong>{name}</Words>
                    </View>
                    <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={say('project_tags_rename')}
                        hitSlop={8}
                        disabled={pending}
                        onPress={() => ask(say('dot_name_label'), name, methodNameMax, setName)}>
                        <SolarIcon name="pen" color={theme.muted} size={20} />
                    </Pressable>
                </View>
                <MethodLines
                    lines={lines}
                    onChange={index => (
                        <Menu
                            label={say('method_line_label', { number: index + 1 })}
                            disabled={pending}
                            groups={[
                                [
                                    {
                                        id: 'write',
                                        icon: 'pen',
                                        label: say('voice_correct_button'),
                                        onPress: () => write(index),
                                    },
                                    {
                                        id: 'remove',
                                        icon: 'trash',
                                        destructive: true,
                                        label: say('method_remove_line_button'),
                                        disabled: lines.length <= methodLinesMin,
                                        onPress: () =>
                                            setLines(now =>
                                                now.filter((_, position) => position !== index)
                                            ),
                                    },
                                ],
                            ]}
                            style={{
                                width: 44,
                                height: 44,
                                marginVertical: -8,
                                alignItems: 'center',
                                justifyContent: 'center',
                            }}>
                            <SolarIcon name="dots" color={theme.muted} size={20} />
                        </Menu>
                    )}
                />
                {lines.length >= methodLinesMax ? null : (
                    <ActionButton
                        variant="ghost"
                        label={say('method_add_line_button')}
                        disabled={pending}
                        onPress={() => write(lines.length)}
                    />
                )}
            </Sheet>
            <View style={actionRow}>
                <ActionButton
                    label={saveLabel}
                    disabled={pending}
                    style={actionKey}
                    onPress={() => onSave({ name, lines })}
                />
                <ActionButton
                    variant="secondary"
                    label={t('common_cancel')}
                    disabled={pending}
                    style={actionKey}
                    onPress={onCancel}
                />
            </View>
        </View>
    )
}
