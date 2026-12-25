import {
    assistantMemoryAllProjectsScope,
    groupAssistantMemoriesByScope,
    memoryInstallationGuidance,
} from '@postdot/core/assistant-settings-forms'
import { useRouter } from 'expo-router'
import { useState } from 'react'
import { RefreshControl, Share, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { SolarIcon } from '../components/Icon'
import { Page } from '../components/PageState'
import { ActionButton } from '../components/primitives/ActionButton'
import { GroupedSection } from '../components/primitives/GroupedSection'
import { Menu } from '../components/primitives/Menu'
import { PageScroll } from '../components/primitives/PageScroll'
import { SettingsRow } from '../components/primitives/SettingsRow'
import { SwitchRow } from '../components/primitives/SwitchRow'
import { showToast } from '../components/Toast'
import { EmptyState, ErrorBanner, LoadingRow } from '../components/ui'
import { isAuthenticationError, readInstallationAccess } from '../lib/api'
import { askBefore } from '../lib/ask'
import { listConversations } from '../lib/assistant-chat'
import {
    assistantMemoryShareText,
    clearAssistantMemories,
    deleteAssistantMemory,
    listAssistantMemories,
    memoryProblem,
    memoryTopics,
    readAssistantMemorySettings,
    saveAssistantMemorySettings,
    type AssistantMemory,
    type AssistantMemoryList,
    type AssistantMemoryStatus,
} from '../lib/assistant-memory'
import { formatDay } from '../lib/dates'
import { formatList } from '../lib/list-format'
import { queryCache, queryKeys } from '../lib/query-cache'
import { useApp } from '../lib/state'
import { contentTextStyle } from '../lib/text-direction'
import { fontFor } from '../lib/theme'
import { useCachedQuery } from '../lib/use-query'

/** Personal Assistant memory: the person's switch, saved preferences by scope, export and erasure. */
export function AssistantMemoryScreen({ onClose }: { readonly onClose: () => void }) {
    const { say, connection: server } = useApp()
    const router = useRouter()
    const status = useCachedQuery(
        server === null ? null : queryKeys.assistantMemorySettings(),
        () => readAssistantMemorySettings(server!)
    )
    const canWrite = status.data?.active === true
    return (
        <Page
            title={say('nav_preferences_assistant_memory')}
            onClose={onClose}
            {...(canWrite
                ? {
                      action: {
                          icon: 'plus' as const,
                          label: say('memory_add'),
                          onPress: () => router.push('/assistant/memory-edit'),
                      },
                  }
                : {})}
            query={status}>
            {data => (
                <PersonalMemoryContent
                    status={data}
                    refreshing={status.isRefreshing}
                    onRefreshStatus={() => void status.refresh()}
                />
            )}
        </Page>
    )
}

function PersonalMemoryContent({
    status,
    refreshing,
    onRefreshStatus,
}: {
    readonly status: AssistantMemoryStatus
    readonly refreshing: boolean
    readonly onRefreshStatus: () => void
}) {
    const { say, theme, locale, connection: server, expireSession } = useApp()
    const router = useRouter()
    const insets = useSafeAreaInsets()
    const [pending, setPending] = useState(false)
    const [problem, setProblem] = useState<string | null>(null)

    const access = useCachedQuery(server === null ? null : queryKeys.access(), signal =>
        readInstallationAccess(server!, signal)
    )
    const memories = useCachedQuery<AssistantMemoryList>(
        server === null ? null : queryKeys.assistantMemories(),
        () => listAssistantMemories(server!)
    )
    const chats = useCachedQuery(
        server === null || server.credentials.kind !== 'cookie' ? null : queryKeys.chats(),
        () => listConversations(server!)
    )
    const knownConversations = new Set((chats.data ?? []).map(item => item.id))

    const entries = memories.data?.memories ?? []
    const count = entries.length
    const groups = groupAssistantMemoriesByScope(entries)
    const installationOff = !status.installation.enabled
    const isInstanceAdmin = access.data?.isAdmin === true
    const guidance = memoryInstallationGuidance({ installationOff, isInstanceAdmin })
    const canWrite = status.active
    const utcDate = (value: number) => formatDay(locale, value, 'UTC')

    function refreshAll() {
        onRefreshStatus()
        void memories.refresh()
    }

    async function run(work: () => Promise<void>, done?: string) {
        if (pending || server === null) return
        setPending(true)
        setProblem(null)
        try {
            await work()
            queryCache.invalidate(queryKeys.assistantMemories())
            queryCache.invalidate(queryKeys.assistantMemorySettings())
            if (done !== undefined) showToast(done)
        } catch (caught) {
            if (isAuthenticationError(caught)) void expireSession()
            else setProblem(say(memoryProblem(caught)))
        } finally {
            setPending(false)
        }
    }

    function shareExport() {
        const text = assistantMemoryShareText(entries, say, utcDate, Date.now())
        void Share.share({
            title: say('memory_file_title'),
            message: text,
        }).catch(() => undefined)
    }

    function entrySubtitle(entry: AssistantMemory): string {
        return formatList(locale, [
            say(memoryTopics[entry.topic]),
            entry.channels === null || entry.channels.length === 0
                ? ''
                : formatList(
                      locale,
                      entry.channels.map(channel => channel.name)
                  ),
            entry.expiresAt === null
                ? ''
                : say('memory_until', { date: utcDate(entry.expiresAt - 1) }),
            entry.basis === null ? '' : say('memory_basis', { text: entry.basis }),
            entry.source === 'assistant'
                ? say('memory_from_conversation', { date: utcDate(entry.createdAt) })
                : say('memory_added_on', { date: utcDate(entry.createdAt) }),
        ])
    }

    const switchHint =
        guidance === 'description'
            ? say('memory_switch_description')
            : guidance === 'installation-admin-link'
              ? say('memory_installation_off_admin')
              : say('memory_installation_off')

    return (
        <PageScroll
            refreshControl={
                <RefreshControl
                    refreshing={refreshing || memories.isRefreshing}
                    onRefresh={refreshAll}
                />
            }
            contentContainerStyle={{
                padding: 20,
                gap: 24,
                paddingBottom: insets.bottom + 24,
            }}>
            <Text
                style={{
                    paddingHorizontal: 4,
                    color: theme.muted,
                    fontFamily: fontFor(400, locale),
                    fontSize: 13,
                    lineHeight: 18,
                }}>
                {say('memory_page_description')}
            </Text>

            {problem === null ? null : <ErrorBanner message={problem} />}

            <GroupedSection title={say('memory_settings_title')}>
                <SwitchRow
                    label={say('memory_switch_title')}
                    hint={switchHint}
                    value={status.enabled && !installationOff}
                    disabled={pending || installationOff}
                    onChange={checked =>
                        void run(async () => {
                            const next = await saveAssistantMemorySettings(server!, checked)
                            queryCache.set(queryKeys.assistantMemorySettings(), next)
                        })
                    }
                />
                {guidance === 'installation-admin-link' ? (
                    <SettingsRow
                        label={say('memory_installation_off_admin_link')}
                        onPress={() => router.push('/assistant/memory-settings')}
                    />
                ) : null}
            </GroupedSection>

            {memories.data === undefined ? (
                memories.error === null ? (
                    <LoadingRow label={say('common_loading')} />
                ) : (
                    <ErrorBanner
                        message={say('memory_load_failed')}
                        onRetry={() => void memories.refresh()}
                    />
                )
            ) : count === 0 ? (
                <View style={{ gap: 16 }}>
                    <EmptyState
                        icon="bookmark"
                        title={say('memory_empty_title')}
                        description={say('memory_empty_description')}
                    />
                    {canWrite ? (
                        <ActionButton
                            icon="plus"
                            label={say('memory_add')}
                            onPress={() => router.push('/assistant/memory-edit')}
                        />
                    ) : null}
                </View>
            ) : (
                <>
                    <Text
                        style={{
                            paddingHorizontal: 4,
                            color: theme.muted,
                            fontFamily: fontFor(400, locale),
                            fontSize: 13,
                            lineHeight: 18,
                        }}>
                        {say('memory_retention')}
                    </Text>

                    {groups.map(([key, group]) => (
                        <GroupedSection
                            key={key}
                            title={
                                key === assistantMemoryAllProjectsScope
                                    ? say('memory_scope_all')
                                    : (group[0]?.projectName ?? say('nav_project'))
                            }>
                            {group.map(entry => (
                                <Menu
                                    row
                                    key={entry.id}
                                    label={say('memory_manage')}
                                    disabled={pending}
                                    groups={[
                                        [
                                            ...(entry.source === 'assistant' &&
                                            entry.sourceRef !== null &&
                                            knownConversations.has(entry.sourceRef)
                                                ? [
                                                      {
                                                          id: 'conversation',
                                                          label: say('memory_from_conversation', {
                                                              date: utcDate(entry.createdAt),
                                                          }),
                                                          onPress: () =>
                                                              router.push({
                                                                  pathname: '/assistant',
                                                                  params: {
                                                                      conversation:
                                                                          entry.sourceRef!,
                                                                      ...(entry.basisMessageId ===
                                                                      null
                                                                          ? {}
                                                                          : {
                                                                                message:
                                                                                    entry.basisMessageId,
                                                                            }),
                                                                  },
                                                              }),
                                                      },
                                                  ]
                                                : []),
                                            {
                                                id: 'edit',
                                                icon: 'pen',
                                                label: say('common_edit'),
                                                disabled: !canWrite,
                                                onPress: () =>
                                                    router.push({
                                                        pathname: '/assistant/memory-edit',
                                                        params: { id: entry.id },
                                                    }),
                                            },
                                        ],
                                        [
                                            {
                                                id: 'delete',
                                                icon: 'trash',
                                                destructive: true,
                                                label: say('common_delete'),
                                                onPress: () =>
                                                    askBefore(
                                                        {
                                                            title: say('memory_delete_title'),
                                                            detail: entry.statement,
                                                            yes: say('common_delete'),
                                                            no: say('common_cancel'),
                                                        },
                                                        () =>
                                                            void run(async () => {
                                                                await deleteAssistantMemory(
                                                                    server!,
                                                                    entry.id
                                                                )
                                                            }, say('common_delete'))
                                                    ),
                                            },
                                        ],
                                    ]}
                                    style={{
                                        flexDirection: 'row',
                                        alignItems: 'center',
                                        gap: 12,
                                        minHeight: 60,
                                        paddingHorizontal: 16,
                                        paddingVertical: 10,
                                    }}>
                                    <View style={{ flex: 1, gap: 4 }}>
                                        <Text
                                            style={{
                                                color: theme.ink,
                                                fontFamily: fontFor(500, locale),
                                                fontSize: 15,
                                                lineHeight: 21,
                                                ...contentTextStyle(entry.statement),
                                            }}>
                                            {entry.statement}
                                        </Text>
                                        <Text
                                            style={{
                                                color: theme.muted,
                                                fontFamily: fontFor(400, locale),
                                                fontSize: 13,
                                                lineHeight: 18,
                                                ...contentTextStyle(entrySubtitle(entry)),
                                            }}>
                                            {entrySubtitle(entry)}
                                        </Text>
                                    </View>
                                    <SolarIcon name="dots" color={theme.muted} size={20} />
                                </Menu>
                            ))}
                        </GroupedSection>
                    ))}

                    <GroupedSection>
                        <SettingsRow
                            showChevron={false}
                            disabled={pending}
                            icon={<SolarIcon name="share" color={theme.ink} size={20} />}
                            label={say('manual_kit_share')}
                            onPress={shareExport}
                        />
                        <SettingsRow
                            destructive
                            showChevron={false}
                            disabled={pending}
                            icon={<SolarIcon name="trash" color={theme.danger} size={20} />}
                            label={say('memory_delete_all')}
                            onPress={() =>
                                askBefore(
                                    {
                                        title: say('memory_delete_all_title'),
                                        detail: `${say('memory_delete_all_description', {
                                            count,
                                        })} ${say('memory_search_erasure')}`,
                                        yes: say('memory_delete_all'),
                                        no: say('common_cancel'),
                                    },
                                    () =>
                                        void run(async () => {
                                            await clearAssistantMemories(server!)
                                        }, say('memory_delete_all'))
                                )
                            }
                        />
                    </GroupedSection>
                </>
            )}
        </PageScroll>
    )
}
