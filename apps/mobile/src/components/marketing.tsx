import DateTimePicker, { DateTimePickerAndroid } from '@react-native-community/datetimepicker'
import { useCallback, useState } from 'react'
import { Platform, Pressable, Switch, Text, View } from 'react-native'

import { getProjectMembership, isAuthenticationError } from '../lib/api'
import { formatDay, localeTag } from '../lib/dates'
import {
    CAMPAIGN_COLORS,
    datesInOrder,
    deleteCampaign,
    readCampaigns,
    readPostMarketing,
    saveCampaign,
    setMarketing,
    setPostMarketing,
    type Campaign,
    type CampaignInput,
} from '../lib/marketing'
import { queryCache, queryKeys } from '../lib/query-cache'
import { useApp } from '../lib/state'
import { studioKey } from '../lib/studio-messages'
import { contentTextStyle } from '../lib/text-direction'
import { fontFor } from '../lib/theme'
import { useCachedQuery } from '../lib/use-query'
import { ChoiceRow } from './ChoiceRow'
import { SolarIcon } from './Icon'
import { ActionButton } from './primitives/ActionButton'
import { BottomSheet } from './primitives/BottomSheet'
import { GroupedSection } from './primitives/GroupedSection'
import { SettingsRow } from './primitives/SettingsRow'
import { TextField } from './primitives/TextField'
import { ConfirmSubject, ErrorBanner, IconButton, MutedText, PickerRow } from './ui'

const colorKeys = {
    campaign_color_blue_label: studioKey('campaign_color_blue_label'),
    campaign_color_violet_label: studioKey('campaign_color_violet_label'),
    campaign_color_pink_label: studioKey('campaign_color_pink_label'),
    campaign_color_amber_label: studioKey('campaign_color_amber_label'),
    campaign_color_green_label: studioKey('campaign_color_green_label'),
    campaign_color_slate_label: studioKey('campaign_color_slate_label'),
}

function useCampaigns() {
    const { client, projectId } = useApp()
    return useCachedQuery(
        client === null || projectId === null ? null : queryKeys.campaigns(projectId),
        useCallback(
            async () =>
                client === null || projectId === null ? null : readCampaigns(client, projectId),
            [client, projectId]
        )
    )
}

/** Campaigns belong to whoever edits the project, as the server decides. */
function useMayEdit() {
    const { client, projectId } = useApp()
    const membership = useCachedQuery(
        client === null || projectId === null ? null : `project-membership:${projectId}`,
        useCallback(
            async (signal: AbortSignal) =>
                client === null || projectId === null
                    ? null
                    : getProjectMembership(client, projectId, signal),
            [client, projectId]
        )
    )
    return membership.data?.role === 'owner' || membership.data?.role === 'editor'
}

function ColorDot({ color, size = 14 }: { readonly color: string | null; readonly size?: number }) {
    const { theme } = useApp()
    return (
        <View
            style={{
                width: size,
                height: size,
                borderRadius: size / 2,
                backgroundColor: color ?? 'transparent',
                borderWidth: color === null ? 1.5 : 0,
                borderColor: theme.muted,
            }}
        />
    )
}

/** The switch of the project, and its campaigns once it is on. */
export function MarketingBlock() {
    const { say, theme, locale, client, projectId, expireSession } = useApp()
    const campaigns = useCampaigns()
    const mayEdit = useMayEdit()
    const [opened, setOpened] = useState<Campaign | 'new' | null>(null)
    const [deleting, setDeleting] = useState(false)
    const [busy, setBusy] = useState(false)
    const [failed, setFailed] = useState(false)
    if (!mayEdit || client === null || projectId === null || campaigns.data === undefined)
        return null
    const list = campaigns.data
    const on = list !== null

    async function change(work: () => Promise<void>) {
        if (busy || projectId === null) return
        setBusy(true)
        setFailed(false)
        try {
            await work()
            setOpened(null)
            setDeleting(false)
        } catch (caught) {
            if (isAuthenticationError(caught)) void expireSession()
            setFailed(true)
        } finally {
            setBusy(false)
            queryCache.invalidate(queryKeys.campaigns(projectId))
        }
    }

    function open(next: Campaign | 'new') {
        setFailed(false)
        setDeleting(false)
        setOpened(next)
    }

    return (
        <View style={{ gap: 8 }}>
            {failed && opened === null ? (
                <ErrorBanner message={say('guideline_save_error')} />
            ) : null}
            <GroupedSection title={say('marketing_tools_title')}>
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
                        {say('marketing_tools_enable_label')}
                    </Text>
                    <Switch
                        accessibilityLabel={say('marketing_tools_enable_label')}
                        value={on}
                        disabled={busy}
                        onValueChange={enabled =>
                            void change(() => setMarketing(client, projectId, enabled))
                        }
                        trackColor={{ false: theme.border, true: theme.action }}
                        thumbColor={theme.surface}
                    />
                </View>
                {(list ?? []).map(campaign => (
                    <SettingsRow
                        key={campaign.id}
                        icon={<ColorDot color={campaign.color} />}
                        label={campaign.name}
                        value={
                            campaign.startsAt === null
                                ? undefined
                                : formatDay(locale, campaign.startsAt, 'UTC')
                        }
                        onPress={() => open(campaign)}
                    />
                ))}
                {on ? (
                    <SettingsRow
                        icon={<SolarIcon name="plus" color={theme.muted} size={22} />}
                        label={say('campaign_add_button')}
                        showChevron={false}
                        onPress={() => open('new')}
                    />
                ) : null}
            </GroupedSection>
            <View style={{ paddingHorizontal: 4 }}>
                <MutedText>
                    {on ? say('marketing_tools_on_note') : say('marketing_tools_description')}
                </MutedText>
            </View>
            <BottomSheet
                visible={opened !== null}
                onClose={() => setOpened(null)}
                canDismiss={() => !busy}
                title={
                    opened === null
                        ? ''
                        : opened === 'new'
                          ? say('campaign_add_button')
                          : deleting
                            ? say('campaign_delete_title')
                            : opened.name
                }>
                {failed ? <ErrorBanner message={say('guideline_save_error')} /> : null}
                {opened === null ? null : deleting && opened !== 'new' ? (
                    <View style={{ gap: 12 }}>
                        <ConfirmSubject title={opened.name} detail={say('campaign_delete_note')} />
                        <ActionButton
                            variant="destructive"
                            label={say('campaign_delete_title')}
                            loading={busy}
                            onPress={() =>
                                void change(() => deleteCampaign(client, projectId, opened.id))
                            }
                        />
                    </View>
                ) : (
                    <CampaignForm
                        key={opened === 'new' ? 'new' : opened.id}
                        campaign={opened === 'new' ? null : opened}
                        busy={busy}
                        onSave={input =>
                            void change(() =>
                                saveCampaign(
                                    client,
                                    projectId,
                                    input,
                                    opened === 'new' ? null : opened.id
                                )
                            )
                        }
                        onDelete={() => setDeleting(true)}
                    />
                )}
            </BottomSheet>
        </View>
    )
}

function CampaignForm({
    campaign,
    busy,
    onSave,
    onDelete,
}: {
    readonly campaign: Campaign | null
    readonly busy: boolean
    readonly onSave: (input: CampaignInput) => void
    readonly onDelete: () => void
}) {
    const { say, theme } = useApp()
    const [input, setInput] = useState<CampaignInput>({
        name: campaign?.name ?? '',
        color: campaign?.color ?? null,
        startsAt: campaign?.startsAt ?? null,
        endsAt: campaign?.endsAt ?? null,
    })
    const set = (patch: Partial<CampaignInput>) => setInput(now => ({ ...now, ...patch }))
    const ordered = datesInOrder(input)
    // A color set through the API stays on offer instead of being lost.
    const known = CAMPAIGN_COLORS.some(([color]) => color === input.color)
    const colors: readonly (readonly [string | null, string])[] = [
        [null, say('campaign_color_none')],
        ...CAMPAIGN_COLORS.map(([color, key]) => [color, say(colorKeys[key])] as const),
        ...(input.color === null || known ? [] : [[input.color, input.color] as const]),
    ]
    return (
        <View style={{ gap: 16 }}>
            <TextField
                label={say('campaign_name_label')}
                value={input.name}
                onChangeText={name => set({ name: name.slice(0, 100) })}
                placeholder={say('campaign_name_placeholder')}
                autoCapitalize="sentences"
                editable={!busy}
            />
            <View
                accessibilityRole="radiogroup"
                accessibilityLabel={say('campaign_color_label')}
                style={{ flexDirection: 'row', flexWrap: 'wrap', marginHorizontal: -6 }}>
                {colors.map(([color, name]) => (
                    <Pressable
                        key={name}
                        accessibilityRole="radio"
                        accessibilityLabel={name}
                        accessibilityState={{ checked: color === input.color }}
                        disabled={busy}
                        onPress={() => set({ color })}
                        style={{
                            width: 44,
                            height: 44,
                            alignItems: 'center',
                            justifyContent: 'center',
                            borderRadius: 22,
                            borderWidth: 2,
                            borderColor: color === input.color ? theme.ink : 'transparent',
                        }}>
                        <ColorDot color={color} size={28} />
                    </Pressable>
                ))}
            </View>
            <DayRow
                label={say('campaign_start_label')}
                value={input.startsAt}
                disabled={busy}
                onChange={startsAt => set({ startsAt })}
            />
            <DayRow
                label={say('campaign_end_label')}
                value={input.endsAt}
                disabled={busy}
                onChange={endsAt => set({ endsAt })}
            />
            {ordered ? null : <ErrorBanner message={say('campaign_dates_invalid')} />}
            <ActionButton
                label={say('common_save')}
                loading={busy}
                disabled={busy || input.name.trim() === '' || !ordered}
                onPress={() => onSave({ ...input, name: input.name.trim() })}
            />
            {campaign === null ? null : (
                <ActionButton
                    variant="ghost"
                    label={say('common_delete')}
                    disabled={busy}
                    onPress={onDelete}
                />
            )}
        </View>
    )
}

/** A day, or none. Days are kept as midnight UTC, so that a zone never moves one. */
function DayRow({
    label,
    value,
    disabled,
    onChange,
}: {
    readonly label: string
    readonly value: number | null
    readonly disabled: boolean
    readonly onChange: (value: number | null) => void
}) {
    const { say, locale } = useApp()
    const [asking, setAsking] = useState(false)
    const shown = new Date(value ?? Date.now())
    const take = (picked: Date | undefined) => {
        if (picked !== undefined)
            onChange(Date.UTC(picked.getUTCFullYear(), picked.getUTCMonth(), picked.getUTCDate()))
    }
    return (
        <View>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                <View style={{ flex: 1 }}>
                    <PickerRow
                        label={label}
                        value={value === null ? '' : formatDay(locale, value, 'UTC')}
                        disabled={disabled}
                        onPress={() => {
                            if (Platform.OS !== 'android') setAsking(current => !current)
                            else
                                DateTimePickerAndroid.open({
                                    value: shown,
                                    mode: 'date',
                                    timeZoneName: 'UTC',
                                    onChange: (event, picked) => {
                                        if (event.type === 'set') take(picked)
                                    },
                                })
                        }}
                    />
                </View>
                {value === null ? null : (
                    <IconButton
                        icon="close"
                        label={`${say('common_clear')}, ${label}`}
                        disabled={disabled}
                        onPress={() => onChange(null)}
                    />
                )}
            </View>
            {asking ? (
                <DateTimePicker
                    value={shown}
                    mode="date"
                    locale={localeTag(locale)}
                    timeZoneName="UTC"
                    onChange={(_event, picked) => take(picked)}
                />
            ) : null}
        </View>
    )
}

/** The campaign of one post, and whether its links are tracked. Nothing shows while it is off. */
export function PostCampaign({ postId }: { readonly postId: string }) {
    const { say, theme, locale, client, projectId } = useApp()
    const campaigns = useCampaigns()
    const mayEdit = useMayEdit()
    const [expanded, setExpanded] = useState(false)
    const [busy, setBusy] = useState(false)
    const on = campaigns.data !== undefined && campaigns.data !== null
    const query = useCachedQuery(
        client === null || projectId === null || !on
            ? null
            : queryKeys.postMarketing(projectId, postId),
        useCallback(
            async () =>
                client === null || projectId === null
                    ? null
                    : readPostMarketing(client, projectId, postId),
            [client, projectId, postId]
        )
    )
    const marketing = query.data
    if (!on || marketing === undefined || marketing === null) return null
    const list = campaigns.data ?? []
    const name =
        list.find(({ id }) => id === marketing.campaignId)?.name ??
        marketing.campaignName ??
        say('post_campaign_none')

    async function save(campaignId: string | null, utmOptOut: boolean) {
        if (client === null || projectId === null || busy) return
        setBusy(true)
        try {
            await setPostMarketing(client, projectId, postId, { campaignId, utmOptOut })
        } catch {
            // What the server keeps shows again below.
        } finally {
            queryCache.invalidate(queryKeys.postMarketing(projectId, postId))
            setBusy(false)
        }
    }

    return (
        <View style={{ marginTop: 20 }}>
            <Pressable
                accessibilityRole="button"
                accessibilityLabel={`${say('post_campaign_label')}: ${name}`}
                accessibilityState={{ expanded }}
                disabled={!mayEdit}
                onPress={() => setExpanded(now => !now)}
                style={{ flexDirection: 'row', alignItems: 'baseline', gap: 8 }}>
                <Text style={{ color: theme.ink, fontFamily: fontFor(600, locale), fontSize: 16 }}>
                    {say('post_campaign_label')}
                </Text>
                <Text
                    numberOfLines={1}
                    style={{
                        flexShrink: 1,
                        color: theme.muted,
                        fontSize: 14,
                        ...contentTextStyle(name),
                    }}>
                    {name}
                </Text>
            </Pressable>
            {mayEdit && expanded ? (
                <View style={{ marginTop: 6 }}>
                    {[{ id: null, name: say('post_campaign_none') }, ...list].map(choice => (
                        <ChoiceRow
                            key={choice.id ?? 'none'}
                            only
                            label={choice.name}
                            checked={choice.id === marketing.campaignId}
                            disabled={busy}
                            onPress={() => void save(choice.id, marketing.utmOptOut)}
                        />
                    ))}
                    <ChoiceRow
                        label={say('post_utm_opt_out_label')}
                        checked={marketing.utmOptOut}
                        disabled={busy}
                        onPress={() => void save(marketing.campaignId, !marketing.utmOptOut)}
                    />
                </View>
            ) : null}
        </View>
    )
}
