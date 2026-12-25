import { Image } from 'expo-image'
import { ActivityIndicator, Pressable, ScrollView, Text, View } from 'react-native'

import { mediaThumbnailSource, type MobileCredentials } from '../../lib/api'
import type { ComposeMediaAltState, ComposeMediaItem } from '../../lib/compose-media'
import { formatLocaleNumber } from '../../lib/dates'
import { useApp } from '../../lib/state'
import { circle, fontFor, RADIUS } from '../../lib/theme'
import { SolarIcon } from '../Icon'
import { Menu } from '../primitives/Menu'
import type { MenuItem } from '../primitives/menu-types'
import { TextField } from '../primitives/TextField'
import { TextAction } from './TextAction'

const MEDIA_THUMB_SIZE = 116

/**
 * Attached media in one ordered horizontal strip. Pressing a picture opens
 * its alt-text editor directly underneath (no sheet); its `⋯` menu reorders,
 * edits or removes the item.
 */
export function ComposeMediaStrip({
    items,
    altState,
    activeKey,
    onSelectKey,
    onChangeAltText,
    onMove,
    onEdit,
    onRemove,
    helpOffered,
    generatingKey,
    generateErrorKey,
    onGenerateAltText,
    busy,
    serverUrl,
    credentials,
    projectId,
    uploadStatus,
}: {
    readonly items: readonly ComposeMediaItem[]
    readonly altState: ComposeMediaAltState
    readonly activeKey: string | null
    readonly onSelectKey: (key: string | null) => void
    readonly onChangeAltText: (item: ComposeMediaItem, value: string) => void
    readonly onMove: (key: string, direction: 'earlier' | 'later') => void
    readonly onEdit: (item: ComposeMediaItem) => void
    readonly onRemove: (item: ComposeMediaItem) => void
    readonly helpOffered: boolean
    readonly generatingKey: string | null
    readonly generateErrorKey: string | null
    readonly onGenerateAltText: (item: ComposeMediaItem) => void
    readonly busy: boolean
    readonly serverUrl: string | null
    readonly credentials: MobileCredentials | null
    readonly projectId: string | null
    readonly uploadStatus: { readonly current: number; readonly total: number } | null
}) {
    const { say, t, theme, locale, rtl } = useApp()
    if (items.length === 0) return null

    const missingSet = new Set(altState.missingKeys)
    const overSet = new Set(altState.overLimitKeys)
    const activeItem = items.find(item => item.key === activeKey) ?? null
    const uploadFraction =
        uploadStatus === null || uploadStatus.total === 0
            ? 0
            : uploadStatus.current / uploadStatus.total

    const activeMissing = activeItem !== null && missingSet.has(activeItem.key)
    const activeOver = activeItem !== null && overSet.has(activeItem.key)
    const activeError =
        activeItem === null
            ? undefined
            : activeMissing
              ? say('editor_field_required', { field: say('media_accessibility_text') })
              : activeOver && altState.maxLength !== null
                ? say('editor_field_max_length', {
                      count: formatLocaleNumber(locale, altState.maxLength),
                  })
                : undefined
    const activeHint =
        activeItem === null
            ? undefined
            : altState.maxLength !== null
              ? `${formatLocaleNumber(locale, activeItem.accessibilityText.length)} / ${formatLocaleNumber(locale, altState.maxLength)}`
              : altState.required
                ? say('builder_required')
                : undefined

    return (
        <View style={{ gap: 12 }}>
            <ScrollView
                horizontal
                keyboardShouldPersistTaps="handled"
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={{ gap: 10, paddingEnd: 4 }}>
                {items.map((item, index) => {
                    const selected = item.key === activeKey
                    const hasAlt = item.accessibilityText.trim().length > 0
                    const needsAlt = missingSet.has(item.key) || overSet.has(item.key)
                    const source =
                        item.kind === 'picked'
                            ? { uri: item.file.uri }
                            : serverUrl !== null && credentials !== null && projectId !== null
                              ? mediaThumbnailSource(
                                    serverUrl,
                                    credentials,
                                    projectId,
                                    item.attachment.assetId
                                )
                              : null

                    const primaryActions: MenuItem[] = [
                        ...(index > 0
                            ? [
                                  {
                                      id: 'earlier',
                                      label: t('compose_media_before'),
                                      icon: rtl
                                          ? ('chevronRight' as const)
                                          : ('chevronLeft' as const),
                                      onPress: () => onMove(item.key, 'earlier'),
                                  },
                              ]
                            : []),
                        ...(index < items.length - 1
                            ? [
                                  {
                                      id: 'later',
                                      label: t('compose_media_after'),
                                      icon: rtl
                                          ? ('chevronLeft' as const)
                                          : ('chevronRight' as const),
                                      onPress: () => onMove(item.key, 'later'),
                                  },
                              ]
                            : []),
                        ...(!item.isVideo
                            ? [
                                  {
                                      id: 'edit',
                                      label: say('media_edit_image'),
                                      icon: 'pen' as const,
                                      onPress: () => onEdit(item),
                                  },
                              ]
                            : []),
                    ]
                    const removeActions: MenuItem[] = [
                        {
                            id: 'remove',
                            label: say('common_remove'),
                            icon: 'trash',
                            destructive: true,
                            onPress: () => onRemove(item),
                        },
                    ]
                    const groups =
                        primaryActions.length > 0
                            ? [primaryActions, removeActions]
                            : [removeActions]

                    const pressLabel = hasAlt
                        ? say('media_accessibility_edit', { filename: item.fileName })
                        : say('media_accessibility_add', { filename: item.fileName })

                    return (
                        <View
                            key={item.key}
                            style={{
                                width: MEDIA_THUMB_SIZE,
                                height: MEDIA_THUMB_SIZE,
                                borderRadius: RADIUS,
                                borderCurve: 'continuous',
                                borderWidth: selected || needsAlt ? 2 : 1,
                                borderColor: needsAlt
                                    ? theme.danger
                                    : selected
                                      ? theme.accent
                                      : theme.border,
                                backgroundColor: theme.recessed,
                                overflow: 'hidden',
                                alignItems: 'center',
                                justifyContent: 'center',
                            }}>
                            <Pressable
                                accessibilityRole="button"
                                accessibilityLabel={pressLabel}
                                accessibilityState={{ selected, disabled: busy }}
                                disabled={busy}
                                onPress={() => onSelectKey(selected ? null : item.key)}
                                style={{
                                    width: MEDIA_THUMB_SIZE,
                                    height: MEDIA_THUMB_SIZE,
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                }}>
                                {item.isVideo || source === null ? (
                                    <SolarIcon name="gallery" color={theme.muted} size={28} />
                                ) : (
                                    <Image
                                        source={source}
                                        cachePolicy="memory-disk"
                                        contentFit="cover"
                                        style={{
                                            width: MEDIA_THUMB_SIZE,
                                            height: MEDIA_THUMB_SIZE,
                                        }}
                                    />
                                )}
                            </Pressable>

                            {item.isVideo ? (
                                <View
                                    pointerEvents="none"
                                    style={{
                                        position: 'absolute',
                                        start: 6,
                                        bottom: 6,
                                        flexDirection: 'row',
                                        alignItems: 'center',
                                        gap: 4,
                                        paddingHorizontal: 7,
                                        paddingVertical: 3,
                                        borderRadius: RADIUS,
                                        backgroundColor: 'rgba(0, 0, 0, 0.65)',
                                    }}>
                                    <SolarIcon name="gallery" color="#ffffff" size={11} />
                                    <Text
                                        style={{
                                            color: '#ffffff',
                                            fontFamily: fontFor(600, locale),
                                            fontSize: 10,
                                        }}>
                                        {t('compose_video_badge')}
                                    </Text>
                                </View>
                            ) : hasAlt || needsAlt ? (
                                <View
                                    pointerEvents="none"
                                    style={{
                                        position: 'absolute',
                                        start: 6,
                                        bottom: 6,
                                        paddingHorizontal: 6,
                                        paddingVertical: 2,
                                        borderRadius: RADIUS,
                                        backgroundColor: needsAlt
                                            ? theme.danger
                                            : 'rgba(0, 0, 0, 0.65)',
                                    }}>
                                    <Text
                                        style={{
                                            color: '#ffffff',
                                            fontFamily: fontFor(600, locale),
                                            fontSize: 10,
                                        }}>
                                        {say('media_accessibility_badge')}
                                    </Text>
                                </View>
                            ) : null}

                            {/* The menu wraps its button: what places it goes around both. */}
                            <View style={{ position: 'absolute', top: 0, end: 0 }}>
                                <Menu
                                    label={t('pub_more_actions')}
                                    disabled={busy}
                                    groups={groups}
                                    style={{
                                        width: 44,
                                        height: 44,
                                        alignItems: 'center',
                                        justifyContent: 'center',
                                        opacity: busy ? 0.45 : 1,
                                    }}>
                                    <View
                                        style={{
                                            width: 30,
                                            height: 30,
                                            borderRadius: RADIUS,
                                            backgroundColor: 'rgba(0, 0, 0, 0.6)',
                                            alignItems: 'center',
                                            justifyContent: 'center',
                                        }}>
                                        <SolarIcon name="dots" color="#ffffff" size={16} />
                                    </View>
                                </Menu>
                            </View>
                        </View>
                    )
                })}
            </ScrollView>

            {activeItem !== null ? (
                <View style={{ gap: 8 }}>
                    <TextField
                        label={say('media_accessibility_text')}
                        value={activeItem.accessibilityText}
                        onChangeText={value => onChangeAltText(activeItem, value)}
                        placeholder={say('media_accessibility_placeholder')}
                        hint={activeHint}
                        error={activeError}
                        editable={!busy}
                        multiline
                        autoCapitalize="sentences"
                    />
                    {helpOffered && !activeItem.isVideo ? (
                        <View style={{ gap: 4 }}>
                            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                                <TextAction
                                    icon="magicWand"
                                    label={say('composer_assist_generate_alt_text')}
                                    disabled={busy || generatingKey !== null}
                                    onPress={() => onGenerateAltText(activeItem)}
                                />
                                {generatingKey === activeItem.key ? (
                                    <ActivityIndicator color={theme.action} size="small" />
                                ) : null}
                            </View>
                            {generateErrorKey === activeItem.key ? (
                                <Text
                                    accessibilityLiveRegion="polite"
                                    style={{
                                        color: theme.danger,
                                        fontFamily: fontFor(400, locale),
                                        fontSize: 13,
                                    }}>
                                    {say('composer_assist_failed')}
                                </Text>
                            ) : null}
                        </View>
                    ) : null}
                </View>
            ) : null}

            {uploadStatus !== null ? (
                <View style={{ gap: 6 }}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                        <ActivityIndicator color={theme.action} size="small" />
                        <Text
                            accessibilityLiveRegion="polite"
                            style={{
                                color: theme.muted,
                                fontFamily: fontFor(500, locale),
                                fontSize: 13,
                                fontVariant: ['tabular-nums'],
                            }}>
                            {`${t('compose_uploading')} ${uploadStatus.current}/${uploadStatus.total}`}
                        </Text>
                    </View>
                    <View
                        style={{
                            height: 4,
                            borderRadius: circle(4),
                            backgroundColor: theme.recessed,
                            overflow: 'hidden',
                        }}>
                        <View
                            style={{
                                width: `${Math.round(uploadFraction * 100)}%`,
                                height: 4,
                                borderRadius: circle(4),
                                backgroundColor: theme.action,
                            }}
                        />
                    </View>
                </View>
            ) : null}
        </View>
    )
}
