import { useRouter } from 'expo-router'
import { useCallback, useEffect, useState } from 'react'
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'

import {
    useScopeChoice,
    useScopeName,
    type OpenScope,
} from '../components/assistant/use-scope-choice'
import { SolarIcon } from '../components/Icon'
import { Menu } from '../components/primitives/Menu'
import { EmptyState, ErrorBanner, LoadingRow } from '../components/ui'
import {
    createSharedConversation,
    isAuthenticationError,
    listProjectSharedConversations,
} from '../lib/api'
import {
    assistantBlockKind,
    type AssistantBlockKind,
    type SharedConversationListItem,
} from '../lib/assistant'
import { scopeBody } from '../lib/conversation-scope'
import { formatDateTime } from '../lib/dates'
import { formatList } from '../lib/list-format'
import { queryCache, queryKeys } from '../lib/query-cache'
import { useApp } from '../lib/state'
import { contentTextStyle } from '../lib/text-direction'
import { fontFor, RADIUS_SM } from '../lib/theme'
import { useCachedQuery } from '../lib/use-query'

/**
 * The shared Assistant conversations of the current project: one row per
 * conversation, newest activity first. A blocked installation (Labs switch
 * off, or no model configured) gets a calm page that says where the
 * administrator turns it on, in Studio.
 */
export function AssistantScreen({ onClose }: { readonly onClose: () => void }) {
    const { say, t, client, projectId, theme, locale, rtl, projectTimeZone, expireSession } =
        useApp()
    const router = useRouter()
    const [creating, setCreating] = useState(false)
    const [createFailed, setCreateFailed] = useState(false)
    const [createBlock, setCreateBlock] = useState<AssistantBlockKind | null>(null)

    const load = useCallback(
        async (signal: AbortSignal) => {
            if (client === null || projectId === null) return []
            return listProjectSharedConversations(client, projectId, signal)
        },
        [client, projectId]
    )
    const conversations = useCachedQuery(
        projectId === null ? null : queryKeys.assistantConversations(projectId),
        load
    )

    useEffect(() => {
        if (isAuthenticationError(conversations.error)) void expireSession()
        if (conversations.error !== null && !isAuthenticationError(conversations.error)) {
            setCreateBlock(assistantBlockKind(conversations.error))
        }
    }, [conversations.error, expireSession])

    const block: AssistantBlockKind | null = createBlock ?? assistantBlockKind(conversations.error)
    const rows = conversations.data ?? null

    const startConversation = useCallback(
        async (scope: OpenScope) => {
            if (client === null || projectId === null || creating) return
            setCreating(true)
            setCreateFailed(false)
            setCreateBlock(null)
            try {
                const created = await createSharedConversation(client, {
                    title: t('assistant_new'),
                    scope: scopeBody(scope),
                })
                queryCache.invalidate(queryKeys.assistantConversations(projectId))
                router.push(`/assistant/${encodeURIComponent(created.id)}`)
            } catch (caught) {
                if (isAuthenticationError(caught)) {
                    void expireSession()
                    return
                }
                const kind = assistantBlockKind(caught)
                if (kind !== null) setCreateBlock(kind)
                else setCreateFailed(true)
            } finally {
                setCreating(false)
            }
        },
        [client, projectId, creating, expireSession, router, t]
    )

    const nameOf = useScopeName()
    const scopes = useScopeChoice({
        projectId,
        current: null,
        submit: say('shared_start_shared'),
        onChoose: scope => void startConversation(scope),
    })

    function openConversation(item: SharedConversationListItem) {
        router.push(`/assistant/${encodeURIComponent(item.id)}`)
    }

    return (
        <SafeAreaView
            style={{ flex: 1, backgroundColor: theme.background }}
            edges={['top', 'bottom', 'left', 'right']}>
            <View
                style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 8,
                    paddingHorizontal: 12,
                    paddingVertical: 6,
                }}>
                <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={t('common_close')}
                    onPress={onClose}
                    hitSlop={6}
                    style={({ pressed }) => ({
                        width: 48,
                        height: 48,
                        alignItems: 'center',
                        justifyContent: 'center',
                        borderRadius: RADIUS_SM,
                        opacity: pressed ? 0.6 : 1,
                    })}>
                    <SolarIcon
                        name={rtl ? 'chevronRight' : 'chevronLeft'}
                        color={theme.ink}
                        size={24}
                    />
                </Pressable>
                <Text
                    accessibilityRole="header"
                    style={{
                        color: theme.ink,
                        fontFamily: fontFor(600, locale),
                        fontSize: 20,
                    }}>
                    {say('shared_history')}
                </Text>
            </View>

            {block !== null ? (
                <EmptyState
                    icon="chat"
                    title={t(
                        block === 'shared_off'
                            ? 'assistant_shared_off_title'
                            : 'assistant_not_configured_title'
                    )}
                    description={t(
                        block === 'shared_off'
                            ? 'assistant_shared_off_body'
                            : 'assistant_not_configured_body'
                    )}
                />
            ) : (
                <View style={{ flex: 1 }}>
                    <View style={{ paddingHorizontal: 16, paddingTop: 8 }}>
                        <Menu
                            label={t('assistant_new')}
                            groups={[scopes.items]}
                            disabled={creating || scopes.items.length === 0}
                            style={{ alignSelf: 'stretch' }}>
                            <View
                                style={{
                                    flexDirection: 'row',
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                    gap: 8,
                                    minHeight: 48,
                                    borderRadius: RADIUS_SM,
                                    backgroundColor: theme.action,
                                    opacity: creating ? 0.6 : 1,
                                }}>
                                <SolarIcon name="plus" color={theme.actionInk} size={20} />
                                <Text
                                    style={{
                                        color: theme.actionInk,
                                        fontFamily: fontFor(600, locale),
                                        fontSize: 15,
                                    }}>
                                    {creating ? t('common_loading') : t('assistant_new')}
                                </Text>
                            </View>
                        </Menu>
                        {createFailed ? (
                            <View style={{ marginTop: 12 }}>
                                <ErrorBanner message={t('pub_action_failed')} />
                            </View>
                        ) : null}
                    </View>
                    {rows === null ? (
                        <View style={{ paddingHorizontal: 16, paddingTop: 24 }}>
                            {conversations.isLoading || conversations.error === null ? (
                                <LoadingRow label={t('common_loading')} />
                            ) : (
                                <ErrorBanner
                                    message={t('assistant_load_failed')}
                                    onRetry={() => void conversations.refresh()}
                                />
                            )}
                        </View>
                    ) : rows.length === 0 ? (
                        <EmptyState
                            icon="chat"
                            title={t('assistant_empty_title')}
                            description={t('assistant_empty_body')}
                        />
                    ) : (
                        <ScrollView
                            style={{ flex: 1 }}
                            contentContainerStyle={{ paddingTop: 16, paddingBottom: 32 }}
                            keyboardShouldPersistTaps="handled"
                            refreshControl={
                                <RefreshControl
                                    refreshing={conversations.isRefreshing}
                                    onRefresh={() => void conversations.refresh()}
                                    tintColor={theme.action}
                                />
                            }>
                            <View
                                style={{
                                    backgroundColor: theme.surface,
                                    borderTopWidth: StyleSheet.hairlineWidth,
                                    borderTopColor: theme.border,
                                }}>
                                {rows.map(item => (
                                    <Pressable
                                        key={item.id}
                                        accessibilityRole="button"
                                        accessibilityLabel={item.title}
                                        onPress={() => openConversation(item)}
                                        style={({ pressed }) => ({
                                            backgroundColor: theme.surface,
                                            borderBottomWidth: StyleSheet.hairlineWidth,
                                            borderBottomColor: theme.border,
                                            paddingHorizontal: 16,
                                            paddingVertical: 12,
                                            gap: 2,
                                            opacity: pressed ? 0.7 : 1,
                                        })}>
                                        <Text
                                            numberOfLines={1}
                                            style={{
                                                color: theme.ink,
                                                fontFamily: fontFor(500, locale),
                                                fontSize: 15,
                                                ...contentTextStyle(item.title),
                                            }}>
                                            {item.title}
                                        </Text>
                                        <Text
                                            numberOfLines={1}
                                            style={{
                                                color: theme.muted,
                                                fontFamily: fontFor(400, locale),
                                                fontSize: 13,
                                            }}>
                                            {formatList(locale, [
                                                nameOf(item.scope),
                                                formatDateTime(
                                                    locale,
                                                    item.lastActivityAt,
                                                    projectTimeZone
                                                ),
                                            ])}
                                        </Text>
                                    </Pressable>
                                ))}
                            </View>
                        </ScrollView>
                    )}
                </View>
            )}
            {scopes.sheet}
        </SafeAreaView>
    )
}
