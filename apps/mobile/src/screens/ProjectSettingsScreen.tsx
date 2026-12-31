import { latePostLimitOptions, latePostLimitText } from '@postdot/core/late-posts'
import { useRouter } from 'expo-router'
import { useMemo, useState } from 'react'
import { Pressable, RefreshControl, Share, Text, View } from 'react-native'

import { ChoiceRow } from '../components/ChoiceRow'
import { SolarIcon } from '../components/Icon'
import { MarketingBlock } from '../components/marketing'
import { Page } from '../components/PageState'
import { ActionButton } from '../components/primitives/ActionButton'
import { BottomSheet } from '../components/primitives/BottomSheet'
import { GroupedSection } from '../components/primitives/GroupedSection'
import { MenuRow } from '../components/primitives/MenuRow'
import { PageScroll } from '../components/primitives/PageScroll'
import { SettingsRow } from '../components/primitives/SettingsRow'
import { TextField as LineField } from '../components/primitives/TextField'
import { Toggle } from '../components/primitives/Toggle'
import { ArchivesBlock } from '../components/project/ArchivesBlock'
import { Block } from '../components/project/Block'
import { BotsBlock } from '../components/project/BotsBlock'
import { FeedsBlock } from '../components/project/FeedsBlock'
import { IdentityBlock } from '../components/project/IdentityBlock'
import { LifecycleBlock } from '../components/project/LifecycleBlock'
import { RetentionBlock } from '../components/project/RetentionBlock'
import { WebhooksBlock } from '../components/project/WebhooksBlock'
import { showToast } from '../components/Toast'
import { ConfirmSubject, ErrorBanner, MutedText } from '../components/ui'
import { isAuthenticationError } from '../lib/api'
import { formatDay, formatZoneTime } from '../lib/dates'
import type { MobileLocale } from '../lib/i18n'
import {
    createShareLink,
    readProjectSettings,
    setLateLimit,
    setRemovalAllowed,
    setTimeZone,
    turnOffShareLink,
    type ShareLink,
    type ShareLinkDays,
} from '../lib/project-settings'
import { invalidateProjectQueries, queryCache, queryKeys } from '../lib/query-cache'
import { useApp } from '../lib/state'
import { studioKey, type StudioMessageKey } from '../lib/studio-messages'
import { contentTextStyle } from '../lib/text-direction'
import { fontFor } from '../lib/theme'
import { findTimeZones } from '../lib/time-zones'
import { useCachedQuery } from '../lib/use-query'

const validity: readonly (readonly [ShareLinkDays, StudioMessageKey])[] = [
    [7, studioKey('share_links_seven_days')],
    [30, studioKey('share_links_thirty_days')],
    [90, studioKey('share_links_ninety_days')],
    [null, studioKey('share_links_no_expiration')],
]

/** More zones than a screen shows help nobody: typing narrows them. */
const SHOWN_ZONES = 40

type Opened =
    | { readonly kind: 'zone' }
    | { readonly kind: 'link' }
    | { readonly kind: 'address'; readonly url: string }
    | { readonly kind: 'turn-off'; readonly link: ShareLink }

/** How the project is set: its clock, its rules, how it writes and who may look. */
export function ProjectSettingsScreen({ onClose }: { readonly onClose: () => void }) {
    const app = useApp()
    const limitText = (minutes: number | null) =>
        minutes === null
            ? say('project_policy_late_always_label')
            : latePostLimitText(minutes, locale)
    const router = useRouter()
    const { say, theme, locale, client, projectId, projectTimeZone, expireSession } = app
    const [opened, setOpened] = useState<Opened | null>(null)
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const query = useCachedQuery(
        projectId === null ? null : queryKeys.projectSettings(projectId),
        async () =>
            client === null || projectId === null ? null : readProjectSettings(client, projectId)
    )
    async function change(work: () => Promise<Opened | null>) {
        if (projectId === null || busy) return
        setBusy(true)
        setError(null)
        try {
            setOpened(await work())
        } catch (caught) {
            if (isAuthenticationError(caught)) void expireSession()
            setError(say('guideline_save_error'))
        } finally {
            setBusy(false)
            queryCache.invalidate(queryKeys.projectSettings(projectId))
        }
    }

    function open(next: Opened) {
        setError(null)
        setOpened(next)
    }

    if (client === null || projectId === null) return null
    const inSheet = opened !== null
    return (
        <>
            <Page title={say('nav_project_configuration')} onClose={onClose} query={query}>
                {({ removal, lateLimit, links }) => (
                    <PageScroll
                        contentContainerStyle={{ padding: 12, paddingBottom: 48, gap: 24 }}
                        refreshControl={
                            <RefreshControl
                                refreshing={query.isRefreshing}
                                onRefresh={() => void query.refresh()}
                                tintColor={theme.action}
                            />
                        }>
                        {error === null || inSheet ? null : <ErrorBanner message={error} />}
                        <IdentityBlock />
                        <Block note={say('project_timezone_description')}>
                            <GroupedSection title={say('project_timezone_title')}>
                                <SettingsRow
                                    icon={<SolarIcon name="clock" color={theme.muted} size={22} />}
                                    label={projectTimeZone.replaceAll('_', ' ')}
                                    // Whoever may share the project may also set its clock.
                                    {...(links === null
                                        ? {}
                                        : { onPress: () => open({ kind: 'zone' }) })}
                                />
                            </GroupedSection>
                        </Block>
                        <Block
                            note={
                                removal.canChange
                                    ? say('project_policy_editors_remove_published_description')
                                    : say('project_policy_owner_only')
                            }>
                            <GroupedSection title={say('project_policy_title')}>
                                <View
                                    style={{
                                        flexDirection: 'row',
                                        alignItems: 'center',
                                        gap: 12,
                                        minHeight: 56,
                                        paddingHorizontal: 16,
                                        paddingVertical: 8,
                                    }}>
                                    <Text
                                        style={{
                                            flex: 1,
                                            color: theme.ink,
                                            fontFamily: fontFor(400, locale),
                                            fontSize: 15,
                                            lineHeight: 21,
                                        }}>
                                        {say('project_policy_editors_remove_published')}
                                    </Text>
                                    <Toggle
                                        accessibilityLabel={say(
                                            'project_policy_editors_remove_published'
                                        )}
                                        value={removal.allowed}
                                        disabled={busy || !removal.canChange}
                                        onValueChange={allowed =>
                                            void change(async () => {
                                                await setRemovalAllowed(client, projectId, allowed)
                                                return null
                                            })
                                        }
                                    />
                                </View>
                            </GroupedSection>
                        </Block>
                        {lateLimit === undefined ? null : (
                            <Block note={say('project_policy_late_description')}>
                                <GroupedSection>
                                    <MenuRow
                                        icon={
                                            <SolarIcon name="clock" color={theme.muted} size={22} />
                                        }
                                        label={say('project_policy_late_label')}
                                        value={limitText(lateLimit)}
                                        disabled={busy || !removal.canChange}
                                        groups={[
                                            latePostLimitOptions(lateLimit).map(minutes => ({
                                                id: String(minutes),
                                                label: limitText(minutes),
                                                selected: minutes === lateLimit,
                                                onPress: () =>
                                                    void change(async () => {
                                                        await setLateLimit(
                                                            client,
                                                            projectId,
                                                            minutes
                                                        )
                                                        return null
                                                    }),
                                            })),
                                        ]}
                                    />
                                </GroupedSection>
                            </Block>
                        )}
                        <Block note={say('links_page_description')}>
                            <GroupedSection>
                                <SettingsRow
                                    icon={<SolarIcon name="link" color={theme.muted} size={22} />}
                                    label={say('links_page_title')}
                                    onPress={() => router.push('/links-page')}
                                />
                            </GroupedSection>
                        </Block>
                        <BotsBlock />
                        <MarketingBlock />
                        {links === null ? null : (
                            <Block note={say('share_links_description')}>
                                <GroupedSection title={say('share_links_title')}>
                                    {activeFirst(links).map(link => (
                                        <Entry
                                            key={link.id}
                                            text={link.label}
                                            note={
                                                link.state === 'revoked'
                                                    ? say('review_links_state_revoked')
                                                    : link.state === 'expired'
                                                      ? say('review_links_state_expired')
                                                      : link.expiresAt === null
                                                        ? say('share_links_no_expiration')
                                                        : say('review_links_valid_until', {
                                                              date: formatDay(
                                                                  locale,
                                                                  link.expiresAt,
                                                                  projectTimeZone
                                                              ),
                                                          })
                                            }
                                            faded={link.state !== 'active'}
                                            {...(link.state === 'active'
                                                ? {
                                                      onPress: () =>
                                                          open({ kind: 'turn-off', link }),
                                                  }
                                                : {})}
                                        />
                                    ))}
                                    <SettingsRow
                                        icon={
                                            <SolarIcon name="plus" color={theme.muted} size={22} />
                                        }
                                        label={say('review_links_create')}
                                        showChevron={false}
                                        onPress={() => open({ kind: 'link' })}
                                    />
                                </GroupedSection>
                            </Block>
                        )}
                        <FeedsBlock />
                        <WebhooksBlock />
                        <RetentionBlock />
                        <ArchivesBlock onOpened={onClose} />
                        <LifecycleBlock kind="project" id={projectId} onLeft={onClose} />
                    </PageScroll>
                )}
            </Page>
            <BottomSheet
                visible={inSheet}
                onClose={() => setOpened(null)}
                canDismiss={() => !busy}
                title={opened === null ? '' : titleOf(opened, say)}>
                {error === null ? null : <ErrorBanner message={error} />}
                {opened?.kind === 'zone' ? (
                    <ZonePanel
                        current={projectTimeZone}
                        busy={busy}
                        onChoose={zone =>
                            void change(async () => {
                                await setTimeZone(client, projectId, zone)
                                await app.renewProjects()
                                invalidateProjectQueries(projectId)
                                showToast(say('project_timezone_saved'))
                                return null
                            })
                        }
                    />
                ) : opened?.kind === 'link' ? (
                    <LinkPanel
                        busy={busy}
                        onCreate={input =>
                            void change(async () => ({
                                kind: 'address',
                                url: await createShareLink(client, projectId, input),
                            }))
                        }
                    />
                ) : opened?.kind === 'address' ? (
                    <View style={{ gap: 12 }}>
                        <Text
                            selectable
                            style={{
                                color: theme.ink,
                                fontFamily: fontFor(400, locale),
                                fontSize: 15,
                                lineHeight: 22,
                                writingDirection: 'ltr',
                            }}>
                            {opened.url}
                        </Text>
                        <ActionButton
                            icon="share"
                            label={say('manual_kit_share')}
                            onPress={() =>
                                void Share.share({ message: opened.url }).catch(() => undefined)
                            }
                        />
                    </View>
                ) : opened?.kind === 'turn-off' ? (
                    <View style={{ gap: 12 }}>
                        <ConfirmSubject title={opened.link.label} />
                        <ActionButton
                            variant="destructive"
                            label={say('review_links_turn_off')}
                            loading={busy}
                            onPress={() =>
                                void change(async () => {
                                    await turnOffShareLink(client, projectId, opened.link.id)
                                    return null
                                })
                            }
                        />
                    </View>
                ) : null}
            </BottomSheet>
        </>
    )
}

function titleOf(opened: Opened, say: ReturnType<typeof useApp>['say']): string {
    switch (opened.kind) {
        case 'zone':
            return say('project_timezone_label')
        case 'link':
            return say('review_links_create')
        case 'address':
            return say('review_links_link')
        case 'turn-off':
            return say('review_links_turn_off')
    }
}

/** A sentence somebody wrote, whole, with what it applies to. */
function Entry({
    text,
    note,
    faded = false,
    onPress,
}: {
    readonly text: string
    readonly note: string
    readonly faded?: boolean
    readonly onPress?: () => void
}) {
    const { theme, locale } = useApp()
    return (
        <Pressable
            accessibilityRole={onPress === undefined ? 'text' : 'button'}
            disabled={onPress === undefined}
            onPress={onPress}
            style={({ pressed }) => ({
                gap: 3,
                paddingHorizontal: 16,
                paddingVertical: 12,
                opacity: faded ? 0.55 : 1,
                backgroundColor: pressed ? theme.recessed : 'transparent',
            })}>
            <Text
                style={{
                    color: theme.ink,
                    fontFamily: fontFor(400, locale),
                    fontSize: 15,
                    lineHeight: 21,
                    ...contentTextStyle(text),
                }}>
                {text}
            </Text>
            <Text style={{ color: theme.muted, fontFamily: fontFor(400, locale), fontSize: 13 }}>
                {note}
            </Text>
        </Pressable>
    )
}

function ZonePanel({
    current,
    busy,
    onChoose,
}: {
    readonly current: string
    readonly busy: boolean
    readonly onChoose: (zone: string) => void
}) {
    const { say, locale } = useApp()
    const [typed, setTyped] = useState('')
    const zones = useMemo(() => findTimeZones(typed, current), [typed, current])
    return (
        <View style={{ gap: 8 }}>
            <LineField
                label={say('project_timezone_search')}
                value={typed}
                onChangeText={setTyped}
                editable={!busy}
            />
            {zones.length === 0 ? <MutedText>{say('project_timezone_empty')}</MutedText> : null}
            {zones.slice(0, SHOWN_ZONES).map(zone => (
                <SettingsRow
                    key={zone}
                    label={zone.replaceAll('_', ' ')}
                    value={clockIn(zone, locale)}
                    selected={zone === current}
                    showChevron={false}
                    onPress={() => {
                        if (!busy && zone !== current) onChoose(zone)
                    }}
                />
            ))}
        </View>
    )
}

/** The hour it is there, the surest way to recognize a zone. */
function clockIn(timeZone: string, locale: MobileLocale): string {
    try {
        return formatZoneTime(locale, Date.now(), timeZone)
    } catch {
        return ''
    }
}

function LinkPanel({
    busy,
    onCreate,
}: {
    readonly busy: boolean
    readonly onCreate: (input: Parameters<typeof createShareLink>[2]) => void
}) {
    const { say } = useApp()
    const [label, setLabel] = useState('')
    const [days, setDays] = useState<ShareLinkDays>(30)
    const [drafts, setDrafts] = useState(false)
    return (
        <View style={{ gap: 14 }}>
            <LineField
                label={say('share_links_label')}
                value={label}
                onChangeText={text => setLabel(text.slice(0, 120))}
                placeholder={say('share_links_label_placeholder')}
                autoCapitalize="sentences"
                editable={!busy}
            />
            <MutedText>{say('review_links_validity_label')}</MutedText>
            <View>
                {validity.map(([choice, key]) => (
                    <ChoiceRow
                        key={key}
                        only
                        label={say(key)}
                        checked={choice === days}
                        disabled={busy}
                        onPress={() => setDays(choice)}
                    />
                ))}
            </View>
            <ChoiceRow
                label={say('share_links_include_drafts')}
                checked={drafts}
                disabled={busy}
                onPress={() => setDrafts(!drafts)}
            />
            <MutedText>{say('share_links_include_drafts_hint')}</MutedText>
            <ActionButton
                label={say('review_links_create')}
                loading={busy}
                disabled={busy || label.trim() === ''}
                onPress={() =>
                    onCreate({
                        label: label.trim(),
                        expiresInDays: days,
                        includeDrafts: drafts,
                    })
                }
            />
        </View>
    )
}

/** Links that no longer open wait at the end. */
function activeFirst(links: readonly ShareLink[]): readonly ShareLink[] {
    return [...links].sort(
        (one, other) => Number(one.state !== 'active') - Number(other.state !== 'active')
    )
}
