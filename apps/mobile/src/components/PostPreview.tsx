import { mediaLimitOf } from '@postdot/core'
import {
    blueskyGlyphs,
    firstPreviewLink,
    linkedInGlyphs,
    mastodonGlyphs,
    postLookFor,
    previewFidelity,
    type PostAction,
    type PostGlyphs,
    pictureStrip,
    previewPictures,
    stripRatio,
    type PostLook,
} from '@postdot/post-look'
import { Image, type ImageSource } from 'expo-image'
import { useMemo, useState, type ReactNode } from 'react'
import { Image as InlineImage, ScrollView, Text, View } from 'react-native'
import Svg, { Path } from 'react-native-svg'

import { formatLocaleNumber } from '../lib/dates'
import { formatList } from '../lib/list-format'
import { editorKind, profileRemoteTraits } from '../lib/provider-capabilities'
import { useApp } from '../lib/state'
import { contentTextStyle } from '../lib/text-direction'
import { fontFor } from '../lib/theme'
import { emojiSegments } from '../lib/word-suggestions'
import { Markdown } from './assistant/Markdown'
import { ChannelAvatar } from './brand/ChannelAvatar'
import { SolarIcon, type IconName } from './Icon'

export interface PreviewPicture {
    readonly id: string
    readonly source: ImageSource
    /** Asked when the first source has no answer, such as a picture without a preview yet. */
    readonly fallback?: ImageSource
    /** Null when only the file knows. */
    readonly kind: 'image' | 'video' | null
}

export interface PreviewChannel {
    readonly name: string
    readonly profileId: string
    readonly imageSource: ImageSource | null
    /** The definition of the channel's profile: its limits, and which network it is. */
    readonly profile: unknown
}

interface Colors {
    readonly page: string
    readonly ink: string
    readonly muted: string
    readonly line: string
}

/** Each kind of page keeps its own paper, as in Studio: a preview is not Postdot's surface. */
function colorsOf(layout: PostLook['layout'] | undefined, dark: boolean): Colors {
    if (layout === 'professional')
        return dark
            ? { page: '#1b1f23', ink: '#e9e9e9', muted: '#b0b7bf', line: '#38434f' }
            : { page: '#ffffff', ink: '#1f2328', muted: '#60666f', line: '#e8e8e8' }
    if (layout === 'message')
        return dark
            ? { page: '#313338', ink: '#dbdee1', muted: '#b5bac1', line: '#3f4147' }
            : { page: '#ffffff', ink: '#313338', muted: '#60666f', line: '#e3e5e8' }
    return dark
        ? { page: '#101010', ink: '#f5f5f5', muted: '#a3a3a3', line: '#2f3336' }
        : { page: '#ffffff', ink: '#171717', muted: '#575757', line: '#dfe3e6' }
}

const GLYPHS: Readonly<Record<string, PostGlyphs>> = {
    bluesky: blueskyGlyphs,
    mastodon: mastodonGlyphs,
    linkedin: linkedInGlyphs,
    facebook: linkedInGlyphs,
}

const ICONS: Readonly<Record<PostAction, IconName>> = {
    reply: 'chatRound',
    repost: 'repeat',
    like: 'heart',
    share: 'share',
}

function Glyph({
    network,
    action,
    color,
    size = 20,
}: {
    readonly network: string
    readonly action: PostAction
    readonly color: string
    readonly size?: number
}) {
    const glyph = GLYPHS[network]?.[action]
    if (glyph === undefined) return <SolarIcon name={ICONS[action]} color={color} size={size} />
    return (
        <Svg width={size} height={size} viewBox={glyph.viewBox}>
            <Path
                d={glyph.path}
                fill={glyph.stroke === true ? 'none' : color}
                stroke={glyph.stroke === true ? color : undefined}
                strokeWidth={glyph.stroke === true ? 1.8 : undefined}
                strokeLinejoin="round"
            />
        </Svg>
    )
}

/** The row under a post. It carries no counts: a preview never invents an audience. */
function Actions({ network, color }: { readonly network: string; readonly color: string }) {
    const { say } = useApp()
    const icon = (name: IconName) => <SolarIcon key={name} name={name} color={color} size={20} />
    const labelled = (action: PostAction, label: string, column: boolean) => (
        <View
            key={action}
            style={{
                flex: 1,
                flexDirection: column ? 'column' : 'row',
                alignItems: 'center',
                justifyContent: 'center',
                gap: column ? 2 : 6,
            }}>
            <Glyph network={network} action={action} color={color} />
            <Text
                numberOfLines={1}
                style={{ color, fontSize: column ? 11 : 13, fontWeight: '600' }}>
                {label}
            </Text>
        </View>
    )
    const row = (children: ReactNode, spread = true) => (
        <View
            importantForAccessibility="no-hide-descendants"
            accessibilityElementsHidden
            style={{
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: spread ? 'space-between' : 'flex-start',
                gap: 16,
                maxWidth: 420,
            }}>
            {children}
        </View>
    )
    if (network === 'linkedin')
        return row([
            labelled('like', say('publication_preview_linkedin_like'), true),
            labelled('reply', say('publication_preview_linkedin_comment'), true),
            labelled('repost', say('publication_preview_linkedin_repost'), true),
            labelled('share', say('publication_preview_linkedin_send'), true),
        ])
    if (network === 'facebook')
        return row([
            labelled('like', say('publication_preview_like'), false),
            labelled('reply', say('publication_preview_comment'), false),
            labelled('share', say('publication_preview_share'), false),
        ])
    if (network === 'instagram')
        return row(
            <>
                {icon('heart')}
                {icon('chatRound')}
                <Glyph network="linkedin" action="share" color={color} />
                <View style={{ marginStart: 'auto' }}>{icon('bookmark')}</View>
            </>,
            false
        )
    if (network === 'x')
        return row([
            icon('chatRound'),
            icon('repeat'),
            icon('heart'),
            icon('chartBars'),
            <View key="end" style={{ flexDirection: 'row', gap: 16 }}>
                {icon('bookmark')}
                {icon('upload')}
            </View>,
        ])
    return row(
        (['reply', 'repost', 'like', 'share'] as const).map(action => (
            <Glyph key={action} network={network} action={action} color={color} />
        ))
    )
}

/** One picture. Alone it keeps its own shape, up to the tallest a feed shows. */
function Picture({
    picture,
    ratio,
    label,
    colors,
    onSize,
}: {
    readonly picture: PreviewPicture
    /** Fixed by the network's grid; absent for a picture shown alone. */
    readonly ratio?: number
    readonly label: string
    readonly colors: Colors
    readonly onSize?: (size: { width: number; height: number }) => void
}) {
    const [own, setOwn] = useState<number | null>(null)
    const [failures, setFailures] = useState(0)
    const source = failures === 0 ? picture.source : picture.fallback
    const shape = ratio ?? Math.max(own ?? 4 / 3, 0.75)
    if (picture.kind === 'video' || source === undefined || failures > 1)
        return (
            <View
                accessible
                accessibilityLabel={label}
                style={{
                    aspectRatio: ratio ?? 16 / 9,
                    alignItems: 'center',
                    justifyContent: 'center',
                    backgroundColor: colors.line,
                }}>
                <SolarIcon name="gallery" color={colors.muted} size={28} />
            </View>
        )
    return (
        <Image
            accessibilityLabel={label}
            source={source}
            contentFit="cover"
            cachePolicy="memory-disk"
            onLoad={({ source: { width, height } }) => {
                if (width <= 0 || height <= 0) return
                setOwn(width / height)
                onSize?.({ width, height })
            }}
            onError={() => setFailures(count => count + 1)}
            style={{ width: '100%', aspectRatio: shape, backgroundColor: colors.line }}
        />
    )
}

/** Low enough for the next picture to show at the edge, so the row reads as one. */
const STRIP_HEIGHT = 170

function StripPicture({
    picture,
    strip,
    radius,
    label,
    colors,
}: {
    readonly picture: PreviewPicture
    readonly strip: NonNullable<ReturnType<typeof pictureStrip>>
    readonly radius: number
    readonly label: string
    readonly colors: Colors
}) {
    const [size, setSize] = useState<{ width: number; height: number } | null>(null)
    const ratio = stripRatio(strip, size?.width, size?.height)
    return (
        <View style={{ width: STRIP_HEIGHT * ratio, borderRadius: radius, overflow: 'hidden' }}>
            <Picture
                picture={picture}
                ratio={ratio}
                label={label}
                colors={colors}
                onSize={setSize}
            />
        </View>
    )
}

function Pictures({
    pictures: attached,
    look,
    limit,
    radius,
    colors,
}: {
    readonly pictures: readonly PreviewPicture[]
    readonly look: PostLook | null
    /** Pictures one message takes under the channel's own rules. */
    readonly limit: number | null
    /** The corners of the frame, none for media drawn edge to edge. */
    readonly radius: number
    readonly colors: Colors
}) {
    const { t, say, locale } = useApp()
    const [width, setWidth] = useState(0)
    const [page, setPage] = useState(0)
    const label = (index: number) => `${t('media_label')} ${formatLocaleNumber(locale, index + 1)}`
    const pictures = previewPictures(look, attached, limit)
    if (pictures.length === 0) return null

    if (look?.gallery?.carousel === true && pictures.length > 1)
        return (
            <View onLayout={({ nativeEvent }) => setWidth(nativeEvent.layout.width)}>
                <ScrollView
                    horizontal
                    pagingEnabled
                    nestedScrollEnabled
                    showsHorizontalScrollIndicator={false}
                    onMomentumScrollEnd={({ nativeEvent }) =>
                        setPage(Math.round(nativeEvent.contentOffset.x / Math.max(1, width)))
                    }>
                    {pictures.map((picture, index) => (
                        <View key={picture.id} style={{ width }}>
                            {/* The network crops every slide to the shape of the first. */}
                            <Picture
                                picture={picture}
                                ratio={1}
                                label={label(index)}
                                colors={colors}
                            />
                        </View>
                    ))}
                </ScrollView>
                <View
                    style={{
                        position: 'absolute',
                        top: 10,
                        end: 10,
                        paddingHorizontal: 8,
                        paddingVertical: 3,
                        borderRadius: 12,
                        backgroundColor: 'rgba(0, 0, 0, 0.6)',
                    }}>
                    <Text style={{ color: '#ffffff', fontSize: 12, fontVariant: ['tabular-nums'] }}>
                        {say('preview_gallery_position', {
                            position: formatLocaleNumber(
                                locale,
                                Math.min(page + 1, pictures.length)
                            ),
                            count: formatLocaleNumber(locale, pictures.length),
                        })}
                    </Text>
                </View>
            </View>
        )

    const strip = pictureStrip(look, pictures.length, limit)
    if (strip !== null)
        return (
            // One row to swipe: every picture at the same height, in its own shape.
            <ScrollView
                horizontal
                nestedScrollEnabled
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={{ gap: 6 }}>
                {pictures.slice(0, strip.shown).map((picture, index) => (
                    <StripPicture
                        key={picture.id}
                        picture={picture}
                        strip={strip}
                        radius={radius}
                        label={label(index)}
                        colors={colors}
                    />
                ))}
            </ScrollView>
        )

    const shown = pictures.slice(0, look?.gallery?.maxVisible ?? 4)
    const hidden = pictures.length - shown.length
    if (shown.length === 1)
        return (
            <View style={{ borderRadius: radius, overflow: 'hidden' }}>
                <Picture picture={shown[0]!} label={label(0)} colors={colors} />
            </View>
        )
    const cell = (index: number, ratio: number) => (
        <View key={shown[index]!.id} style={{ flex: 1 }}>
            <Picture picture={shown[index]!} ratio={ratio} label={label(index)} colors={colors} />
            {hidden > 0 && look?.gallery?.countOverlay === true && index === shown.length - 1 ? (
                <View
                    style={{
                        position: 'absolute',
                        top: 0,
                        bottom: 0,
                        start: 0,
                        end: 0,
                        alignItems: 'center',
                        justifyContent: 'center',
                        backgroundColor: 'rgba(0, 0, 0, 0.45)',
                    }}>
                    <Text style={{ color: '#ffffff', fontSize: 20, fontWeight: '600' }}>
                        {`+${formatLocaleNumber(locale, hidden)}`}
                    </Text>
                </View>
            ) : null}
        </View>
    )
    const gap = 2
    // Two side by side, three as one tall and two stacked, four in a square.
    return (
        <View style={{ borderRadius: radius, overflow: 'hidden', gap }}>
            {shown.length === 3 ? (
                <View style={{ flexDirection: 'row', gap }}>
                    <View style={{ flex: 1 }}>{cell(0, 3 / 4)}</View>
                    <View style={{ flex: 1, gap }}>
                        {cell(1, 3 / 2)}
                        {cell(2, 3 / 2)}
                    </View>
                </View>
            ) : (
                Array.from({ length: Math.ceil(shown.length / 2) }, (_, row) => (
                    <View key={row} style={{ flexDirection: 'row', gap }}>
                        {cell(row * 2, shown.length === 2 ? 1 : 3 / 2)}
                        {row * 2 + 1 < shown.length
                            ? cell(row * 2 + 1, shown.length === 2 ? 1 : 3 / 2)
                            : null}
                    </View>
                ))
            )}
        </View>
    )
}

const noEmojis: ReadonlyMap<string, string> = new Map()

/**
 * The post as one channel shows it, drawn from the same look and the same rules as Studio's
 * preview. The text uses the phone's own typeface, as the networks do.
 */
export function PostPreview({
    channel,
    title,
    messages,
    pictures,
    threadPictures,
    emojis,
}: {
    readonly channel: PreviewChannel
    /** What the channel publishes as a title, empty when it takes none. */
    readonly title: string
    /** The first message, then the replies of its thread. */
    readonly messages: readonly string[]
    readonly pictures: readonly PreviewPicture[]
    /** What each reply attaches, by reply. */
    readonly threadPictures?: readonly (readonly PreviewPicture[])[]
    /** Where the server's own emojis are drawn from, by name. */
    readonly emojis?: ReadonlyMap<string, string>
}) {
    const { say, dark, locale, theme } = useApp()
    const look = postLookFor(
        (channel.profile as { execution?: { kind?: string; contractId?: string } } | null)
            ?.execution
    )
    const network = channel.profileId
    const [unfolded, setUnfolded] = useState<ReadonlySet<string>>(new Set())
    const colors = colorsOf(look?.layout, dark)
    const [body = '', ...replies] = messages
    const { fold, exclusions } = useMemo(
        () =>
            previewFidelity({
                rule: look?.text,
                profile: channel.profile,
                text: body,
                media: pictures.map(({ id, kind }) => ({ assetId: id, family: kind })),
            }),
        [look, channel.profile, body, pictures]
    )

    const article = look?.layout === 'article'
    const professional = look?.layout === 'professional'
    const card = look?.card === true
    const mediaFirst = look?.mediaFirst === true
    const edgeToEdge = card || professional || (article && mediaFirst)
    const corner = network === 'x' ? 16 : 8
    const headline = title.trim()
    const link = look?.linkCard === 'card' && pictures.length === 0 ? firstPreviewLink(body) : null
    const threaded = replies.length > 0
    // The text runs across the page, or beside the avatar as on X, Bluesky or Discord.
    const column = !edgeToEdge && !article
    const actions = look !== null && !article && look.layout !== 'message' && look.actions !== false

    // A network that has no emojis of its own shows the name as it is written.
    const drawn =
        profileRemoteTraits(channel.profile, network).provider?.composerEmoji === true
            ? (emojis ?? noEmojis)
            : noEmojis

    const kind = editorKind(channel.profile)
    const words = (text: string) => {
        if (kind !== 'plain') return <Markdown text={text} size={15} discord={kind === 'discord'} />
        const cut = unfolded.has(text) ? undefined : fold?.(text)
        const folded = cut?.folded === true
        return (
            <Text
                selectable
                // As on the network, the "…" opens the rest.
                onPress={
                    folded ? () => setUnfolded(current => new Set([...current, text])) : undefined
                }
                accessibilityLabel={
                    folded ? `${cut.shown}… ${say('preview_text_continues')}` : undefined
                }
                style={{
                    color: colors.ink,
                    fontSize: 15,
                    lineHeight: 21,
                    ...contentTextStyle(text),
                }}>
                {look?.captionAuthor === true ? (
                    <Text style={{ fontWeight: '600' }}>{`${channel.name} `}</Text>
                ) : null}
                {emojiSegments(folded ? cut.shown : text, drawn).map((segment, index) =>
                    segment.kind === 'text' ? (
                        segment.value
                    ) : (
                        // Inside a line of text only the platform's own image lays out.
                        <InlineImage
                            key={index}
                            accessibilityLabel={`:${segment.shortcode}:`}
                            source={{ uri: segment.imageUrl }}
                            style={{ width: 17, height: 17 }}
                        />
                    )
                )}
                {folded ? <Text style={{ color: colors.muted }}>{'… '}</Text> : null}
            </Text>
        )
    }
    const media = (
        <Pictures
            pictures={pictures}
            look={look}
            limit={mediaLimitOf(channel.profile)}
            radius={edgeToEdge ? 0 : corner}
            colors={colors}
        />
    )
    const avatar = (size: number) => (
        <View style={{ width: size, height: size, borderRadius: size / 2, overflow: 'hidden' }}>
            <ChannelAvatar
                name={channel.name}
                imageSource={channel.imageSource}
                size={size}
                backgroundColor={colors.line}
                foregroundColor={colors.ink}
            />
        </View>
    )
    const author = (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Text
                numberOfLines={1}
                style={{
                    flex: 1,
                    color: colors.ink,
                    fontSize: 15,
                    fontWeight: '600',
                    ...contentTextStyle(channel.name),
                }}>
                {channel.name}
            </Text>
            {look === null ||
            article ||
            look.layout === 'message' ||
            look.menu === 'none' ? null : (
                <SolarIcon
                    name={look.menu === 'vertical' ? 'dotsVertical' : 'dots'}
                    color={colors.muted}
                    size={18}
                />
            )}
        </View>
    )
    const linkCard =
        link === null ? null : (
            <View
                style={{
                    paddingHorizontal: 12,
                    paddingVertical: 10,
                    borderWidth: 1,
                    borderColor: colors.line,
                    borderRadius: professional ? 4 : 12,
                }}>
                <Text style={{ color: colors.muted, fontSize: 12 }}>
                    {say('preview_link_card')}
                </Text>
                <Text
                    numberOfLines={1}
                    style={{ color: colors.ink, fontSize: 14, fontWeight: '600' }}>
                    {link.host}
                </Text>
                <Text numberOfLines={1} style={{ color: colors.muted, fontSize: 12 }}>
                    {link.path}
                </Text>
            </View>
        )
    const heading =
        headline === '' ? null : (
            <Text
                style={{
                    color: colors.ink,
                    fontSize: article ? 22 : 16,
                    lineHeight: article ? 28 : 22,
                    fontWeight: '700',
                    ...contentTextStyle(headline),
                }}>
                {headline}
            </Text>
        )
    const empty = body.trim() === '' && headline === '' && pictures.length === 0

    const message = (
        text: string,
        attached: ReactNode,
        first: boolean,
        last: boolean,
        key: number
    ) => (
        <View key={key} style={{ flexDirection: 'row', gap: 10 }}>
            <View style={{ alignItems: 'center' }}>
                {avatar(40)}
                {last ? null : (
                    <View
                        style={{
                            flex: 1,
                            width: 2,
                            marginTop: 4,
                            borderRadius: 1,
                            backgroundColor: colors.line,
                        }}
                    />
                )}
            </View>
            <View style={{ flex: 1, gap: 8, paddingBottom: last ? 0 : 18 }}>
                <View style={{ gap: 2 }}>
                    {author}
                    {first ? heading : null}
                    {text.trim() === '' ? null : words(text)}
                </View>
                {first ? linkCard : null}
                {attached}
                {actions ? <Actions network={network} color={colors.muted} /> : null}
            </View>
        </View>
    )

    const left = exclusions.map(exclusion => {
        const number = (value: number) => formatLocaleNumber(locale, value)
        if (exclusion.kind === 'text_over_limit')
            return say('preview_left_out_text', {
                count: number(exclusion.count - exclusion.limit),
                limit: number(exclusion.limit),
            })
        return exclusion.kind === 'media_over_limit'
            ? say('preview_left_out_media', {
                  count: number(exclusion.dropped),
                  limit: number(exclusion.limit),
              })
            : say('preview_left_out_format', { count: number(exclusion.dropped) })
    })

    return (
        <View style={{ gap: 8 }}>
            <View
                testID="post-preview"
                style={{
                    borderRadius: 8,
                    borderCurve: 'continuous',
                    borderWidth: 1,
                    borderColor: colors.line,
                    backgroundColor: colors.page,
                    overflow: 'hidden',
                }}>
                {empty ? (
                    <Text
                        style={{
                            padding: 24,
                            textAlign: 'center',
                            color: colors.muted,
                            fontFamily: fontFor(400, locale),
                            fontSize: 14,
                            lineHeight: 20,
                        }}>
                        {say('publication_new_preview_empty')}
                    </Text>
                ) : column || threaded ? (
                    <View style={{ padding: 14 }}>
                        {message(body, media, true, !threaded, 0)}
                        {replies.map((reply, index) =>
                            message(
                                reply,
                                <Pictures
                                    pictures={threadPictures?.[index] ?? []}
                                    look={look}
                                    limit={mediaLimitOf(channel.profile)}
                                    radius={corner}
                                    colors={colors}
                                />,
                                false,
                                index === replies.length - 1,
                                index + 1
                            )
                        )}
                    </View>
                ) : (
                    <>
                        <View
                            style={{
                                flexDirection: 'row',
                                alignItems: 'center',
                                gap: 10,
                                padding: 12,
                            }}>
                            {avatar(card ? 34 : 40)}
                            <View style={{ flex: 1 }}>{author}</View>
                        </View>
                        {mediaFirst ? media : null}
                        {mediaFirst && actions ? (
                            <View style={{ paddingHorizontal: 12, paddingTop: 12 }}>
                                <Actions network={network} color={colors.ink} />
                            </View>
                        ) : null}
                        {headline === '' && body.trim() === '' ? null : (
                            <View
                                style={{
                                    paddingHorizontal: 12,
                                    paddingTop: mediaFirst ? 10 : 0,
                                    paddingBottom: 12,
                                    gap: 8,
                                }}>
                                {heading}
                                {body.trim() === '' ? null : words(body)}
                                {linkCard}
                            </View>
                        )}
                        {mediaFirst ? null : media}
                        {!mediaFirst && actions ? (
                            <View style={{ padding: 12 }}>
                                <Actions network={network} color={colors.muted} />
                            </View>
                        ) : null}
                    </>
                )}
            </View>
            {left.length === 0 ? null : (
                <Text
                    style={{
                        color: theme.danger,
                        fontFamily: fontFor(400, locale),
                        fontSize: 13,
                        lineHeight: 19,
                    }}>
                    {`${say('preview_left_out_label')} ${formatList(locale, left)}`}
                </Text>
            )}
        </View>
    )
}
