import * as Haptics from 'expo-haptics'
import { useRouter } from 'expo-router'
import { useCallback, useMemo, type ReactNode } from 'react'
import { Pressable, RefreshControl, ScrollView, Text, View } from 'react-native'

import { ProviderLogo } from '../components/brand/ProviderLogo'
import { SolarIcon } from '../components/Icon'
import { PostRowItem } from '../components/PostRowItem'
import { useApprovalCount } from '../components/tabs/use-approval-count'
import { ErrorBanner, LoadingRow, Screen } from '../components/ui'
import { listAllPublications, listProjectInboxPage, listPublicationsPage } from '../lib/api'
import { formatDay, formatLocaleNumber, weekdayLabels } from '../lib/dates'
import { isRtlLocale } from '../lib/i18n'
import { daysOfWeek, homeSections, type HomePlan } from '../lib/post-rows'
import { queryKeys } from '../lib/query-cache'
import { dayKey, nextDayKey, type QueuePublication } from '../lib/queue'
import { useApp } from '../lib/state'
import { contentTextStyle } from '../lib/text-direction'
import { fontFor, RADIUS } from '../lib/theme'
import { useOpenPublication } from '../lib/use-open-publication'
import { useCachedQuery } from '../lib/use-query'

const DAY = 86_400_000
const SHOWN = 4

/** One question per line of the plan, as Studio asks them: never cut from a first page. */
function useHomePlan() {
    const { client, projectId } = useApp()
    const load = useCallback(
        async (signal: AbortSignal): Promise<HomePlan> => {
            if (client === null || projectId === null)
                return { troubled: [], late: [], next: [], drafts: [], week: [] }
            const now = Date.now()
            const read = async (options: Parameters<typeof listPublicationsPage>[2]) =>
                (
                    await listPublicationsPage(client, projectId, {
                        includeSummary: false,
                        limit: 50,
                        signal,
                        ...options,
                    })
                ).publications
            const [failed, ambiguous, late, next, drafts, week] = await Promise.all([
                read({ state: 'failed' }),
                read({ state: 'ambiguous' }),
                read({ state: 'scheduled', to: now, sort: 'scheduled_desc' }),
                read({ from: now, sort: 'scheduled_asc' }),
                read({ state: 'draft', sort: 'updated_desc' }),
                listAllPublications(client, projectId, {
                    from: now - DAY,
                    to: now + 8 * DAY,
                    signal,
                }),
            ])
            return { troubled: [...failed, ...ambiguous], late, next, drafts, week }
        },
        [client, projectId]
    )
    return useCachedQuery(projectId === null ? null : queryKeys.home(projectId), load)
}

function useUnanswered() {
    const { client, projectId } = useApp()
    const load = useCallback(
        async (signal: AbortSignal) =>
            client === null || projectId === null
                ? []
                : (
                      await listProjectInboxPage(client, projectId, {
                          status: 'unreplied',
                          limit: 3,
                          signal,
                      })
                  ).comments,
        [client, projectId]
    )
    return useCachedQuery(projectId === null ? null : `${queryKeys.inbox(projectId)}:home`, load)
}

function Block({
    title,
    action,
    children,
}: {
    readonly title: string
    readonly action?: { readonly label: string; readonly onPress: () => void } | undefined
    readonly children: ReactNode
}) {
    const { theme, locale } = useApp()
    return (
        <View style={{ gap: 10 }}>
            <View
                style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    minHeight: 24,
                    paddingHorizontal: 16,
                }}>
                <Text
                    accessibilityRole="header"
                    style={{ color: theme.ink, fontFamily: fontFor(600, locale), fontSize: 15 }}>
                    {title}
                </Text>
                {action === undefined ? null : (
                    <Pressable
                        accessibilityRole="button"
                        hitSlop={12}
                        onPress={action.onPress}
                        style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}>
                        <Text
                            style={{
                                color: theme.muted,
                                fontFamily: fontFor(500, locale),
                                fontSize: 14,
                            }}>
                            {action.label}
                        </Text>
                    </Pressable>
                )}
            </View>
            {children}
        </View>
    )
}

function Card({ children }: { readonly children: ReactNode }) {
    const { theme } = useApp()
    return (
        <View
            style={{
                marginHorizontal: 12,
                overflow: 'hidden',
                borderRadius: RADIUS,
                backgroundColor: theme.surface,
            }}>
            {children}
        </View>
    )
}

/** Seven days, side by side: a busy one shows its networks, a free one stays quiet. */
function Week({
    items,
    onOpen,
}: {
    readonly items: readonly QueuePublication[]
    readonly onOpen: (day: string) => void
}) {
    const { say, theme, locale, projectTimeZone } = useApp()
    const today = dayKey(Date.now(), projectTimeZone)
    const keys = useMemo(() => {
        const list = [today]
        while (list.length < 7) list.push(nextDayKey(list.at(-1)!))
        return list
    }, [today])
    const days = useMemo(
        () => daysOfWeek(items, timestamp => dayKey(timestamp, projectTimeZone)),
        [items, projectTimeZone]
    )
    const weekdays = weekdayLabels(locale)
    return (
        <View style={{ flexDirection: 'row', gap: 6, paddingHorizontal: 12 }}>
            {keys.map(key => {
                const noon = Date.parse(`${key}T12:00:00Z`)
                const date = new Date(noon)
                const day = days.get(key)
                const profiles = [
                    ...new Set((day?.publications ?? []).map(item => item.channelProfileId)),
                ]
                return (
                    <Pressable
                        key={key}
                        accessibilityRole="button"
                        accessibilityLabel={`${formatDay(locale, noon, 'UTC')}, ${say('home_day_posts', { count: day?.posts ?? 0 })}`}
                        onPress={() => {
                            void Haptics.selectionAsync().catch(() => undefined)
                            onOpen(key)
                        }}
                        style={({ pressed }) => ({
                            flex: 1,
                            alignItems: 'center',
                            gap: 4,
                            paddingTop: 10,
                            paddingBottom: 8,
                            borderRadius: RADIUS,
                            backgroundColor: day === undefined ? theme.recessed : theme.plannedDay,
                            opacity: pressed ? 0.7 : 1,
                        })}>
                        <Text
                            numberOfLines={1}
                            // Arabic writes its days whole: the name shrinks rather than losing its end.
                            adjustsFontSizeToFit
                            minimumFontScale={0.6}
                            maxFontSizeMultiplier={1.2}
                            style={{
                                alignSelf: 'stretch',
                                marginHorizontal: 1,
                                textAlign: 'center',
                                color: theme.muted,
                                fontFamily: fontFor(400, locale),
                                fontSize: 11,
                            }}>
                            {weekdays[(date.getUTCDay() + 6) % 7]}
                        </Text>
                        <Text
                            style={{
                                color:
                                    key === today
                                        ? theme.accent
                                        : day === undefined
                                          ? theme.muted
                                          : theme.ink,
                                fontFamily: fontFor(600, locale),
                                fontSize: 18,
                                fontVariant: ['tabular-nums'],
                            }}>
                            {formatLocaleNumber(locale, date.getUTCDate())}
                        </Text>
                        <View
                            style={{
                                flexDirection: 'row',
                                alignItems: 'center',
                                gap: 2,
                                height: 14,
                            }}>
                            {profiles.slice(0, profiles.length > 2 ? 1 : 2).map(profile => (
                                <ProviderLogo key={profile} profileId={profile} size={12} />
                            ))}
                            {profiles.length > 2 ? (
                                <Text
                                    style={{
                                        color: theme.muted,
                                        fontFamily: fontFor(500, locale),
                                        fontSize: 11,
                                        fontVariant: ['tabular-nums'],
                                    }}>
                                    {`+${formatLocaleNumber(locale, profiles.length - 1)}`}
                                </Text>
                            ) : null}
                        </View>
                    </Pressable>
                )
            })}
        </View>
    )
}

/** Where a day starts on the phone, with the blocks and the words of Studio's Overview. */
export function OverviewScreen() {
    const { say, t, theme, locale } = useApp()
    const router = useRouter()
    const plan = useHomePlan()
    const comments = useUnanswered()
    const approvals = useApprovalCount()
    const sections = useMemo(
        () => (plan.data === undefined ? null : homeSections(plan.data, Date.now())),
        [plan.data]
    )
    const open = useOpenPublication()
    const showList = (filter: 'attention' | 'scheduled' | 'drafts') =>
        router.navigate({ pathname: '/planning', params: { view: 'list', filter } })
    const more = (count: number, filter: 'attention' | 'scheduled' | 'drafts') =>
        count > SHOWN
            ? {
                  label: `${say('common_view_all')} ${formatLocaleNumber(locale, count)}`,
                  onPress: () => showList(filter),
              }
            : undefined
    const quiet = {
        color: theme.muted,
        fontFamily: fontFor(400, locale),
        fontSize: 14,
    } as const

    return (
        <Screen>
            <ScrollView
                contentContainerStyle={{ paddingTop: 16, paddingBottom: 32, gap: 28 }}
                refreshControl={
                    <RefreshControl
                        refreshing={plan.isRefreshing}
                        onRefresh={() => {
                            void plan.refresh()
                            void comments.refresh()
                        }}
                        tintColor={theme.action}
                    />
                }>
                {plan.error !== null && !plan.isLoading ? (
                    <View style={{ paddingHorizontal: 16 }}>
                        <ErrorBanner
                            message={t('queue_load_failed')}
                            onRetry={() => void plan.refresh()}
                        />
                    </View>
                ) : null}
                {sections === null ? (
                    plan.error === null ? (
                        <View style={{ paddingHorizontal: 16 }}>
                            <LoadingRow label={t('common_loading')} />
                        </View>
                    ) : null
                ) : (
                    <>
                        <Block
                            title={say('home_attention_title')}
                            action={more(sections.attention.length, 'attention')}>
                            {sections.attention.length === 0 && approvals === 0 ? (
                                <View
                                    style={{
                                        flexDirection: 'row',
                                        alignItems: 'center',
                                        gap: 10,
                                        paddingHorizontal: 16,
                                    }}>
                                    <SolarIcon name="check" color={theme.published} size={20} />
                                    <Text style={quiet}>{say('home_attention_empty')}</Text>
                                </View>
                            ) : (
                                <Card>
                                    {approvals > 0 ? (
                                        <Pressable
                                            accessibilityRole="button"
                                            onPress={() => router.push('/approvals')}
                                            style={({ pressed }) => ({
                                                flexDirection: 'row',
                                                alignItems: 'center',
                                                gap: 12,
                                                minHeight: 56,
                                                paddingHorizontal: 16,
                                                backgroundColor: pressed
                                                    ? theme.recessed
                                                    : theme.surface,
                                                borderBottomWidth:
                                                    sections.attention.length > 0 ? 1 : 0,
                                                borderBottomColor: theme.recessed,
                                            })}>
                                            <Text
                                                style={{
                                                    flex: 1,
                                                    color: theme.ink,
                                                    fontFamily: fontFor(600, locale),
                                                    fontSize: 15,
                                                }}>
                                                {say('home_approvals_label')}
                                            </Text>
                                            <Text
                                                style={{
                                                    color: theme.attention,
                                                    fontFamily: fontFor(600, locale),
                                                    fontSize: 15,
                                                }}>
                                                {formatLocaleNumber(locale, approvals)}
                                            </Text>
                                            <SolarIcon
                                                name={
                                                    isRtlLocale(locale)
                                                        ? 'chevronLeft'
                                                        : 'chevronRight'
                                                }
                                                color={theme.muted}
                                                size={16}
                                            />
                                        </Pressable>
                                    ) : null}
                                    {sections.attention.slice(0, SHOWN).map((row, index, all) => (
                                        <PostRowItem
                                            key={row.key}
                                            row={row}
                                            waiting
                                            last={index === all.length - 1}
                                            onPress={open}
                                        />
                                    ))}
                                </Card>
                            )}
                        </Block>

                        <Block title={say('home_week_title')}>
                            <Week
                                items={plan.data?.week ?? []}
                                onOpen={day =>
                                    router.navigate({
                                        pathname: '/planning',
                                        params: { view: 'calendar', day },
                                    })
                                }
                            />
                        </Block>

                        <Block
                            title={say('home_next_title')}
                            action={more(sections.next.length, 'scheduled')}>
                            {sections.next.length === 0 ? (
                                <Text style={{ ...quiet, paddingHorizontal: 16 }}>
                                    {say('home_next_empty')}
                                </Text>
                            ) : (
                                <Card>
                                    {sections.next.slice(0, SHOWN).map((row, index, all) => (
                                        <PostRowItem
                                            key={row.key}
                                            row={row}
                                            last={index === all.length - 1}
                                            onPress={open}
                                        />
                                    ))}
                                </Card>
                            )}
                        </Block>

                        {(comments.data ?? []).length > 0 ? (
                            <Block title={say('home_comments_title')}>
                                <Card>
                                    {(comments.data ?? []).map((comment, index, all) => (
                                        <Pressable
                                            key={`${comment.publicationId}:${comment.id}`}
                                            accessibilityRole="button"
                                            onPress={() => router.navigate('/inbox')}
                                            style={({ pressed }) => ({
                                                gap: 4,
                                                paddingHorizontal: 16,
                                                paddingVertical: 12,
                                                backgroundColor: pressed
                                                    ? theme.recessed
                                                    : theme.surface,
                                                borderBottomWidth: index === all.length - 1 ? 0 : 1,
                                                borderBottomColor: theme.recessed,
                                            })}>
                                            <Text
                                                numberOfLines={1}
                                                style={{ ...quiet, fontSize: 13 }}>
                                                {comment.authorName ?? comment.authorHandle}
                                            </Text>
                                            <Text
                                                numberOfLines={2}
                                                style={{
                                                    color: theme.ink,
                                                    fontFamily: fontFor(400, locale),
                                                    fontSize: 15,
                                                    lineHeight: 21,
                                                    ...contentTextStyle(comment.body),
                                                }}>
                                                {comment.body}
                                            </Text>
                                        </Pressable>
                                    ))}
                                </Card>
                            </Block>
                        ) : null}

                        {sections.drafts.length > 0 ? (
                            <Block
                                title={say('queue_drafts')}
                                action={more(sections.drafts.length, 'drafts')}>
                                <Card>
                                    {sections.drafts.slice(0, SHOWN).map((row, index, all) => (
                                        <PostRowItem
                                            key={row.key}
                                            row={row}
                                            last={index === all.length - 1}
                                            onPress={open}
                                        />
                                    ))}
                                </Card>
                            </Block>
                        ) : null}
                    </>
                )}
            </ScrollView>
        </Screen>
    )
}
