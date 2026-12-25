import type { ImageDesign } from '@postdot/core'
import { Image } from 'expo-image'
import { useState, type ReactNode } from 'react'
import { FlatList, Pressable, RefreshControl, ScrollView, Text, View } from 'react-native'

import { isAuthenticationError } from '../../lib/api'
import { askBefore } from '../../lib/ask'
import { saveDesignFile, type DesignFileKind } from '../../lib/design-files'
import {
    deleteDesign,
    designPreviewSource,
    listDesigns,
    setDesignTemplate,
} from '../../lib/image-designs'
import { editImage } from '../../lib/image-editing'
import { queryCache, queryKeys } from '../../lib/query-cache'
import { refusalWord } from '../../lib/refusals'
import { canShareOut } from '../../lib/share'
import { useApp } from '../../lib/state'
import { contentTextStyle } from '../../lib/text-direction'
import { fontFor, RADIUS_SM } from '../../lib/theme'
import { useCachedQuery } from '../../lib/use-query'
import { SolarIcon } from '../Icon'
import { ActionButton } from '../primitives/ActionButton'
import { Menu } from '../primitives/Menu'
import type { MenuProps } from '../primitives/menu-types'
import { SearchField } from '../primitives/SearchField'
import { showToast } from '../Toast'
import { EmptyState, ErrorBanner, LoadingRow } from '../ui'

type Say = ReturnType<typeof useApp>['say']

function useDesignsQuery(wanted = true) {
    const { client, projectId } = useApp()
    return useCachedQuery(
        projectId === null || !wanted ? null : queryKeys.imageDesigns(projectId),
        async () => (client === null || projectId === null ? [] : listDesigns(client, projectId))
    )
}

export const useDesigns = (wanted = true): readonly ImageDesign[] =>
    useDesignsQuery(wanted).data ?? []

/** The files a design can leave as, for the menus that offer them. */
export function designFileItems(
    say: Say,
    choose: (kind: DesignFileKind) => void
): MenuProps['groups'][number] {
    if (!canShareOut()) return []
    return [
        {
            id: 'svg',
            icon: 'download',
            label: say('image_design_svg_label'),
            onPress: () => choose('svg'),
        },
        {
            id: 'postdot',
            icon: 'download',
            label: say('image_design_file_label'),
            onPress: () => choose('postdot'),
        },
    ]
}

/** One design: its picture and its name. */
function DesignTile({
    design,
    width,
    onPress,
    menu,
}: {
    readonly design: ImageDesign
    /** In a row that slides. In a grid it takes its share. */
    readonly width?: number
    readonly onPress: () => void
    /** What else can be done with it, beside its name. */
    readonly menu?: MenuProps['groups']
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
            <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                <View style={{ flex: 1 }}>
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
                {menu === undefined ? null : (
                    <Menu
                        label={say('assistant_history_actions', { title: design.name })}
                        groups={menu}
                        style={{
                            width: 40,
                            height: 40,
                            alignItems: 'center',
                            justifyContent: 'center',
                            marginEnd: -8,
                        }}>
                        <SolarIcon name="dots" color={theme.muted} size={18} />
                    </Menu>
                )}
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
 * The designs of the project, a place of their own beside its files. A press opens one, and the
 * menu beside its name says what else it can do.
 */
export function DesignsLibrary() {
    const { say, t, theme, client, connection, projectId, expireSession } = useApp()
    const query = useDesignsQuery()
    const [search, setSearch] = useState('')
    const [busy, setBusy] = useState(false)

    const open = (design: ImageDesign, asCopy: boolean) => {
        void editImage({ kind: 'design', designId: design.id, asCopy })
    }

    async function change(work: () => Promise<void>) {
        if (projectId === null || busy) return
        setBusy(true)
        try {
            await work()
        } catch (caught) {
            if (isAuthenticationError(caught)) void expireSession()
            else showToast(say('image_design_save_error'))
        } finally {
            setBusy(false)
            queryCache.invalidate(queryKeys.imageDesigns(projectId))
        }
    }

    async function saveToPhone(design: ImageDesign, kind: DesignFileKind) {
        if (connection === null || busy) return
        setBusy(true)
        try {
            if (await saveDesignFile(connection, design, kind)) showToast(say('editor_saved'))
        } catch (caught) {
            if (isAuthenticationError(caught)) void expireSession()
            else showToast(say(refusalWord(caught)))
        } finally {
            setBusy(false)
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
                                menu={[
                                    [
                                        {
                                            id: 'edit',
                                            icon: 'pen',
                                            label: design.isTemplate
                                                ? say('image_template_edit_label')
                                                : say('common_edit'),
                                            onPress: () => open(design, false),
                                        },
                                        {
                                            id: 'template',
                                            icon: 'copy',
                                            label: design.isTemplate
                                                ? say('image_template_undo_label')
                                                : say('image_template_make_label'),
                                            onPress: () =>
                                                void change(() =>
                                                    setDesignTemplate(
                                                        client,
                                                        projectId,
                                                        design,
                                                        !design.isTemplate
                                                    )
                                                ),
                                        },
                                    ],
                                    designFileItems(say, kind => void saveToPhone(design, kind)),
                                    [
                                        {
                                            id: 'delete',
                                            icon: 'trash',
                                            destructive: true,
                                            label: say('common_delete'),
                                            onPress: () =>
                                                askBefore(
                                                    {
                                                        title: say('image_design_delete_title'),
                                                        detail: say(
                                                            'image_design_delete_description'
                                                        ),
                                                        yes: say('common_delete'),
                                                        no: t('common_cancel'),
                                                    },
                                                    () =>
                                                        void change(() =>
                                                            deleteDesign(
                                                                client,
                                                                projectId,
                                                                design.id
                                                            )
                                                        )
                                                ),
                                        },
                                    ],
                                ]}
                            />
                        </View>
                    )}
                />
            )}
        </View>
    )
}
