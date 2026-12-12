import type { Channel } from '@postdot/client'
import * as ImagePicker from 'expo-image-picker'
import { useCallback, useEffect, useState } from 'react'
import { Image, Pressable, Text, View } from 'react-native'

import { SolarIcon } from '../components/Icon'
import {
    AppButton,
    CadenceConfirm,
    DateTimePickerFields,
    ErrorBanner,
    LoadingRow,
    MutedText,
    ScrollScreen,
    Segmented,
    TextField,
    TitleRow,
} from '../components/ui'
import {
    createPost,
    getChannelProfile,
    isAuthenticationError,
    isCadenceConflict,
    isTimeoutError,
    listChannels,
    MobileApiError,
    uploadPickedMedia,
    type CadenceConflictError,
    type CreateIntent,
    type PickedMediaFile,
} from '../lib/api'
import {
    civilFromTimestamp,
    scheduleErrorKey,
    timestampFromCivil,
    type CivilDateTime,
} from '../lib/dates'
import { useApp } from '../lib/state'
import {
    countGraphemes,
    findGraphemeViolation,
    getBodyTextConstraint,
    type BodyTextConstraint,
} from '../lib/text-constraints'

type ScheduleMode = 'now' | 'later'

interface PendingCadence {
    readonly conflict: CadenceConflictError
    readonly intent: CreateIntent
    readonly assetIds: readonly string[]
}

export function ComposeScreen({ onCreated }: { readonly onCreated: () => void }) {
    const { t, client, projectId, theme, connection, projectTimeZone, expireSession } = useApp()
    const [channels, setChannels] = useState<readonly Channel[] | null>(null)
    const [constraints, setConstraints] = useState<ReadonlyMap<string, BodyTextConstraint | null>>(
        new Map()
    )
    const [selected, setSelected] = useState<ReadonlySet<string>>(new Set())
    const [title, setTitle] = useState('')
    const [text, setText] = useState('')
    const [mode, setMode] = useState<ScheduleMode>('now')
    const [civil, setCivil] = useState<CivilDateTime>(() =>
        civilFromTimestamp(Date.now() + 24 * 3_600_000, projectTimeZone)
    )
    const [media, setMedia] = useState<readonly PickedMediaFile[]>([])
    const [error, setError] = useState<string | null>(null)
    const [done, setDone] = useState<'posted' | 'draft' | null>(null)
    const [busy, setBusy] = useState(false)
    const [cadence, setCadence] = useState<PendingCadence | null>(null)

    const loadChannels = useCallback(async () => {
        if (client === null || projectId === null) return
        try {
            const loaded = await listChannels(client, projectId)
            const active = loaded.filter(channel => channel.state === 'active')
            setChannels(active)
            setSelected(new Set(active.map(channel => channel.id)))
            const profiles = await Promise.all(
                active.map(async channel => {
                    try {
                        const profile = await getChannelProfile(client, projectId, channel.id)
                        return [channel.id, getBodyTextConstraint(profile)] as const
                    } catch {
                        return [channel.id, null] as const
                    }
                })
            )
            setConstraints(new Map(profiles))
        } catch (caught) {
            if (isAuthenticationError(caught)) {
                void expireSession()
                return
            }
            setError(isTimeoutError(caught) ? t('request_timeout') : t('compose_load_failed'))
        }
    }, [client, projectId, t, expireSession])

    useEffect(() => {
        void loadChannels()
    }, [loadChannels])

    async function pickMedia() {
        const permission = await ImagePicker.requestMediaLibraryPermissionsAsync()
        if (!permission.granted) return
        const result = await ImagePicker.launchImageLibraryAsync({
            mediaTypes: ['images'],
            quality: 0.85,
        })
        if (result.canceled || result.assets.length === 0) return
        const asset = result.assets[0]!
        setMedia(current => [
            ...current,
            {
                uri: asset.uri,
                fileName: asset.fileName ?? `photo-${Date.now()}.jpg`,
                mimeType: asset.mimeType ?? null,
                ...(asset.fileSize === undefined ? {} : { size: asset.fileSize }),
            },
        ])
    }

    function toggleChannel(channelId: string) {
        setSelected(current => {
            const next = new Set(current)
            if (next.has(channelId)) next.delete(channelId)
            else next.add(channelId)
            return next
        })
    }

    function errorMessageFor(caught: unknown): string {
        if (caught instanceof MobileApiError) {
            if (caught.code === 'timeout') return t('request_timeout')
            if (caught.code === 'file_too_large') return t('media_file_too_large')
            if (caught.code === 'file_type_not_allowed') return t('media_file_type_not_allowed')
            if (caught.status === 422 && caught.message.length > 0) return caught.message
        }
        return t('compose_create_failed')
    }

    async function attemptCreate(
        intent: CreateIntent,
        assetIds: readonly string[],
        cadenceConfirmation?: string
    ): Promise<boolean> {
        if (client === null || projectId === null) return false
        try {
            await createPost(client, projectId, {
                title,
                text: text.trim(),
                channelIds: [...selected],
                intent,
                cadenceConfirmation,
                mediaAssetIds: assetIds,
            })
            setCadence(null)
            setDone(intent.kind === 'draft' ? 'draft' : 'posted')
            setText('')
            setTitle('')
            setMedia([])
            return true
        } catch (caught) {
            if (isAuthenticationError(caught)) {
                void expireSession()
                return false
            }
            if (isCadenceConflict(caught)) {
                setCadence({ conflict: caught, intent, assetIds })
                return false
            }
            setError(errorMessageFor(caught))
            return false
        }
    }

    async function submit(action: 'publish' | 'draft') {
        if (client === null || projectId === null || connection === null) return
        setError(null)
        setDone(null)
        if (text.trim().length === 0) {
            setError(t('compose_text_required'))
            return
        }
        if (selected.size === 0) {
            setError(t('compose_select_channel'))
            return
        }
        const violation = findGraphemeViolation(
            text,
            [...selected].map(channelId => ({
                channelName: channels?.find(channel => channel.id === channelId)?.name ?? channelId,
                constraint: constraints.get(channelId) ?? null,
            }))
        )
        if (violation !== null) {
            setError(t('compose_text_too_long'))
            return
        }
        let intent: CreateIntent
        if (action === 'draft') {
            intent = { kind: 'draft' }
        } else if (mode === 'later') {
            const parsed = timestampFromCivil(civil, projectTimeZone)
            if (typeof parsed !== 'number') {
                setError(t(scheduleErrorKey(parsed)))
                return
            }
            if (parsed <= Date.now()) {
                setError(t('schedule_error_past'))
                return
            }
            intent = { kind: 'later', scheduledAt: parsed }
        } else {
            intent = { kind: 'now' }
        }
        setBusy(true)
        try {
            const assetIds: string[] = []
            for (const file of media) {
                assetIds.push(
                    await uploadPickedMedia(
                        connection.serverUrl,
                        client,
                        connection.credentials,
                        projectId,
                        file
                    )
                )
            }
            await attemptCreate(intent, assetIds)
        } catch (caught) {
            if (isAuthenticationError(caught)) {
                void expireSession()
                return
            }
            setError(errorMessageFor(caught))
        } finally {
            setBusy(false)
        }
    }

    async function confirmCadence() {
        if (cadence === null) return
        setBusy(true)
        await attemptCreate(cadence.intent, cadence.assetIds, cadence.conflict.confirmation)
        setBusy(false)
    }

    const graphemeCount = countGraphemes(text)
    const tightestLimit = [...selected].reduce<number | null>((tightest, channelId) => {
        const limit = constraints.get(channelId)?.maxGraphemes ?? null
        if (limit === null) return tightest
        return tightest === null ? limit : Math.min(tightest, limit)
    }, null)

    return (
        <ScrollScreen>
            <TitleRow title={t('compose_title')} />
            <TextField
                label={t('compose_title_label')}
                value={title}
                onChangeText={setTitle}
                testID="compose-title"
            />
            <TextField
                label={t('compose_text_label')}
                value={text}
                onChangeText={setText}
                hint={
                    tightestLimit === null
                        ? t('compose_text_hint')
                        : `${t('compose_text_hint')} ${graphemeCount}/${tightestLimit}`
                }
                multiline
                autoCapitalize="sentences"
                testID="compose-text"
            />

            <View style={{ gap: 8 }}>
                <Text
                    style={{
                        color: theme.foreground,
                        fontFamily: 'HostGrotesk',
                        fontSize: 14,
                        fontWeight: '500',
                    }}>
                    {t('channels_label')}
                </Text>
                {channels === null ? <LoadingRow label={t('common_loading')} /> : null}
                {(channels ?? []).map(channel => {
                    const isSelected = selected.has(channel.id)
                    return (
                        <Pressable
                            key={channel.id}
                            accessibilityRole="checkbox"
                            accessibilityLabel={channel.name}
                            accessibilityState={{ checked: isSelected }}
                            onPress={() => toggleChannel(channel.id)}
                            style={{
                                flexDirection: 'row',
                                alignItems: 'center',
                                gap: 10,
                                minHeight: 44,
                                paddingHorizontal: 12,
                                borderRadius: 3,
                                borderWidth: 1,
                                borderColor: theme.border,
                                backgroundColor: theme.raised,
                            }}>
                            <View
                                style={{
                                    width: 20,
                                    height: 20,
                                    borderRadius: 3,
                                    borderWidth: 1,
                                    borderColor: theme.border,
                                    backgroundColor: isSelected ? theme.action : 'transparent',
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                }}>
                                {isSelected ? (
                                    <SolarIcon
                                        name="check"
                                        color={theme.actionForeground}
                                        size={13}
                                    />
                                ) : null}
                            </View>
                            <Text
                                style={{
                                    color: theme.foreground,
                                    fontFamily: 'HostGrotesk',
                                    fontSize: 15,
                                }}>
                                {channel.name}
                            </Text>
                        </Pressable>
                    )
                })}
            </View>

            <View style={{ gap: 8 }}>
                <Text
                    style={{
                        color: theme.foreground,
                        fontFamily: 'HostGrotesk',
                        fontSize: 14,
                        fontWeight: '500',
                    }}>
                    {t('schedule_label')}
                </Text>
                <Segmented<ScheduleMode>
                    label={t('schedule_label')}
                    value={mode}
                    onChange={setMode}
                    options={[
                        { value: 'now', label: t('schedule_now') },
                        { value: 'later', label: t('schedule_later') },
                    ]}
                />
                {mode === 'later' ? (
                    <DateTimePickerFields civil={civil} onChange={setCivil} disabled={busy} />
                ) : null}
                <MutedText>{t('compose_hint_delivery')}</MutedText>
            </View>

            <View style={{ gap: 8 }}>
                <Text
                    style={{
                        color: theme.foreground,
                        fontFamily: 'HostGrotesk',
                        fontSize: 14,
                        fontWeight: '500',
                    }}>
                    {t('media_label')}
                </Text>
                {media.length > 0 ? (
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
                        {media.map((file, index) => (
                            <View key={`${file.uri}-${index}`}>
                                <Image
                                    source={{ uri: file.uri }}
                                    accessibilityLabel={file.fileName}
                                    style={{
                                        width: 84,
                                        height: 84,
                                        borderRadius: 3,
                                        backgroundColor: theme.recessed,
                                    }}
                                />
                                <Pressable
                                    accessibilityRole="button"
                                    accessibilityLabel={t('media_remove')}
                                    hitSlop={8}
                                    onPress={() =>
                                        setMedia(current => current.filter((_, i) => i !== index))
                                    }
                                    style={{
                                        position: 'absolute',
                                        top: 4,
                                        right: 4,
                                    }}>
                                    <SolarIcon name="close" color={theme.foreground} size={18} />
                                </Pressable>
                            </View>
                        ))}
                    </View>
                ) : null}
                <AppButton
                    label={t('media_add')}
                    variant="secondary"
                    icon="gallery"
                    onPress={() => void pickMedia()}
                />
            </View>

            {error !== null ? <ErrorBanner message={error} /> : null}
            {cadence !== null ? (
                <CadenceConfirm
                    warnings={cadence.conflict.warnings}
                    busy={busy}
                    onConfirm={() => void confirmCadence()}
                    onCancel={() => setCadence(null)}
                />
            ) : null}
            {done !== null ? (
                <View style={{ gap: 8 }}>
                    <Text
                        accessibilityLiveRegion="polite"
                        style={{
                            color: theme.foreground,
                            fontFamily: 'HostGrotesk',
                            fontSize: 14,
                        }}>
                        {done === 'draft' ? t('compose_draft_done') : t('compose_done')}
                    </Text>
                    <AppButton label={t('nav_queue')} variant="secondary" onPress={onCreated} />
                </View>
            ) : null}
            <AppButton
                label={busy ? t('compose_saving') : t('compose_submit')}
                disabled={busy}
                onPress={() => void submit('publish')}
            />
            <AppButton
                label={t('compose_save_draft')}
                variant="secondary"
                disabled={busy}
                onPress={() => void submit('draft')}
            />
        </ScrollScreen>
    )
}
