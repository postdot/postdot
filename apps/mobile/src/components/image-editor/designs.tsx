import type { ImageDesign } from '@postdot/core'
import * as Haptics from 'expo-haptics'
import { Image } from 'expo-image'
import { useState, type ReactNode } from 'react'
import { FlatList, Pressable, RefreshControl, ScrollView, Text, View } from 'react-native'

import { isAuthenticationError } from '../../lib/api'
import {
    deleteDesign,
    designPreviewSource,
    listDesigns,
    setDesignTemplate,
} from '../../lib/image-designs'
import { editImage } from '../../lib/image-editing'
import { queryCache, queryKeys } from '../../lib/query-cache'
import { useApp } from '../../lib/state'
import { contentTextStyle } from '../../lib/text-direction'
import { fontFor, RADIUS_SM } from '../../lib/theme'
import { useCachedQuery } from '../../lib/use-query'
import { SolarIcon } from '../Icon'
import { ActionButton } from '../primitives/ActionButton'
import { BottomSheet } from '../primitives/BottomSheet'
import { SearchField } from '../primitives/SearchField'
import { SettingsRow } from '../primitives/SettingsRow'
import { showToast } from '../Toast'
import { ConfirmSubject, EmptyState, ErrorBanner, LoadingRow } from '../ui'

function useDesignsQuery(wanted = true) {
    const { client, projectId } = useApp()
    return useCachedQuery(
        projectId === null || !wanted ? null : queryKeys.imageDesigns(projectId),
        async () => (client === null || projectId === null ? [] : listDesigns(client, projectId))
    )
}

export const useDesigns = (wanted = true): readonly ImageDesign[] =>
    useDesignsQuery(wanted).data ?? []

/** One design: its picture and its name. */
function DesignTile({
    design,
    width,
    onPress,
    onLongPress,
}: {
    readonly design: ImageDesign
    /** In a row that slides. In a grid it takes its share. */
    readonly width?: number
    readonly onPress: () => void
    readonly onLongPress?: () => void
}) {
    const { say, theme, locale, connection } = useApp()
    if (connection === null) return null
    return (
        <Pressable
            accessibilityRole="button"
            accessibilityLabel={
                design.isTemplate ? `${design.name}, ${say('image_template_label')}` : design.name
            }
            onPress={onPress}
            {...(onLongPress === undefined
                ? {}
                : {
                      onLongPress: () => {
                          void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(
                              () => undefined
                          )
                          onLongPress()
                      },
                  })}
            style={({ pressed }) => ({
                ...(width === undefined ? { flex: 1 } : { width }),
                gap: 6,
                opacity: pressed ? 0.7 : 1,
            })}>
            <Image
                source={designPreviewSource(connection.serverUrl, connection.credentials, design)}
                contentFit="contain"
                style={{
                    width: '100%',
                    aspectRatio: 4 / 3,
                    borderRadius: RADIUS_SM,
                    backgroundColor: theme.recessed,
                }}
            />
            <View>
                <Text
                    numberOfLines={1}
                    style={{
                        color: theme.ink,
                        fontFamily: fontFor(500, locale),
                        fontSize: 13,
                        ...contentTextStyle(design.name),
                    }}>
                    {design.name}
                </Text>
                {design.isTemplate ? (
                    <Text
                        style={{
                            color: theme.muted,
                            fontFamily: fontFor(400, locale),
                            fontSize: 12,
                        }}>
                        {say('image_template_label')}
                    </Text>
                ) : null}
            </View>
        </Pressable>
    )
}

/** Designs in one row that slides. */
export function DesignRow({
    title,
    designs,
    onPress,
}: {
    readonly title: string
    readonly designs: readonly ImageDesign[]
    readonly onPress: (design: ImageDesign) => void
}): ReactNode {
    const { theme, locale } = useApp()
    if (designs.length === 0) return null
    return (
        <View style={{ gap: 8 }}>
            <Text
                accessibilityRole="header"
                style={{
                    paddingHorizontal: 16,
                    color: theme.muted,
                    fontFamily: fontFor(500, locale),
                    fontSize: 13,
                }}>
                {title}
            </Text>
            <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={{ paddingHorizontal: 16, gap: 10 }}>
                {designs.map(design => (
                    <DesignTile
                        key={design.id}
                        design={design}
                        width={112}
                        onPress={() => onPress(design)}
                    />
                ))}
            </ScrollView>
        </View>
    )
}

/**
 * The designs of the project, a place of their own beside its files. A press opens one, a long
 * press says what else it can do.
 */
export function DesignsLibrary() {
    const { say, t, theme, client, projectId, expireSession } = useApp()
    const query = useDesignsQuery()
    const [search, setSearch] = useState('')
    const [held, setHeld] = useState<ImageDesign | null>(null)
    const [deleting, setDeleting] = useState(false)
    const [busy, setBusy] = useState(false)

    const open = (design: ImageDesign, asCopy: boolean) => {
        setHeld(null)
        void editImage({ kind: 'design', designId: design.id, asCopy })
    }

    async function change(work: () => Promise<void>) {
        if (projectId === null || busy) return
        setBusy(true)
        try {
            await work()
            setHeld(null)
        } catch (caught) {
            if (isAuthenticationError(caught)) void expireSession()
            else showToast(say('image_design_save_error'))
        } finally {
            setBusy(false)
            queryCache.invalidate(queryKeys.imageDesigns(projectId))
        }
    }

    if (client === null || projectId === null) return null
    const designs = query.data ?? []
    const wanted = search.trim().toLocaleLowerCase()
    const shown = designs.filter(({ name }) => name.toLocaleLowerCase().includes(wanted))
    return (
        <View style={{ flex: 1 }}>
            {designs.length === 0 ? null : (
                <View style={{ paddingHorizontal: 16, paddingBottom: 12 }}>
                    <SearchField
                        label={say('image_designs_search_label')}
                        value={search}
                        onChangeText={setSearch}
                    />
                </View>
            )}
            {query.data === undefined ? (
                <View style={{ paddingHorizontal: 16 }}>
                    {query.isLoading || query.error === null ? (
                        <LoadingRow label={t('common_loading')} />
                    ) : (
                        <ErrorBanner
                            message={t('api_request_failed')}
                            onRetry={() => void query.refresh()}
                        />
                    )}
                </View>
            ) : (
                <FlatList
                    data={shown}
                    numColumns={2}
                    keyExtractor={design => design.id}
                    keyboardShouldPersistTaps="handled"
                    columnWrapperStyle={{ gap: 12 }}
                    contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 24, gap: 16 }}
                    refreshControl={
                        <RefreshControl
                            refreshing={query.isRefreshing}
                            onRefresh={() => void query.refresh()}
                            tintColor={theme.action}
                        />
                    }
                    ListEmptyComponent={
                        designs.length > 0 ? (
                            <EmptyState icon="magnifier" title={say('image_designs_no_results')} />
                        ) : (
                            <View style={{ gap: 4 }}>
                                <EmptyState
                                    icon="palette"
                                    title={say('image_designs_empty_title')}
                                    description={say('image_designs_empty_description')}
                                />
                                <ActionButton
                                    icon="plus"
                                    variant="secondary"
                                    label={say('media_source_blank_image_label')}
                                    onPress={() => void editImage({ kind: 'blank' })}
                                    style={{ alignSelf: 'center' }}
                                />
                            </View>
                        )
                    }
                    renderItem={({ item: design }) => (
                        <View style={{ width: '48%' }}>
                            <DesignTile
                                design={design}
                                onPress={() => open(design, design.isTemplate)}
                                onLongPress={() => {
                                    setDeleting(false)
                                    setHeld(design)
                                }}
                            />
                        </View>
                    )}
                />
            )}
            <BottomSheet
                visible={held !== null}
                onClose={() => setHeld(null)}
                canDismiss={() => !busy}
                title={deleting ? '' : (held?.name ?? '')}>
                {held === null ? null : deleting ? (
                    <View style={{ gap: 12 }}>
                        <ConfirmSubject
                            title={say('image_design_delete_title')}
                            detail={say('image_design_delete_description')}
                        />
                        <ActionButton
                            variant="destructive"
                            label={say('common_delete')}
                            loading={busy}
                            onPress={() =>
                                void change(() => deleteDesign(client, projectId, held.id))
                            }
                        />
                    </View>
                ) : (
                    <View>
                        <SettingsRow
                            icon={<SolarIcon name="pen" color={theme.muted} size={22} />}
                            label={
                                held.isTemplate
                                    ? say('image_template_edit_label')
                                    : say('common_edit')
                            }
                            showChevron={false}
                            onPress={() => open(held, false)}
                        />
                        <SettingsRow
                            icon={<SolarIcon name="copy" color={theme.muted} size={22} />}
                            label={
                                held.isTemplate
                                    ? say('image_template_undo_label')
                                    : say('image_template_make_label')
                            }
                            showChevron={false}
                            onPress={() =>
                                void change(() =>
                                    setDesignTemplate(client, projectId, held, !held.isTemplate)
                                )
                            }
                        />
                        <SettingsRow
                            destructive
                            icon={<SolarIcon name="trash" color={theme.danger} size={22} />}
                            label={say('common_delete')}
                            showChevron={false}
                            onPress={() => setDeleting(true)}
                        />
                    </View>
                )}
            </BottomSheet>
        </View>
    )
}
