import type { Channel } from '@postdot/client'
import * as ImagePicker from 'expo-image-picker'
import * as Linking from 'expo-linking'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Alert, Image, Platform, Pressable, Text, View } from 'react-native'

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
import {
    appendPickedMedia,
    isVideoPickedMedia,
    mediaPermissionDeniedKey,
    removePickedMediaAt,
} from '../lib/media-attachments'
import { invalidateProjectQueries, isQueryCanceled, queryKeys } from '../lib/query-cache'
import { useApp } from '../lib/state'
import {
    countGraphemes,
    findGraphemeViolation,
    getBodyTextConstraint,
    type BodyTextConstraint,
} from '../lib/text-constraints'
import { fontFor } from '../lib/theme'
import { useCachedQuery } from '../lib/use-query'

type ScheduleMode = 'now' | 'later'

interface PendingCadence {
    readonly conflict: CadenceConflictError
    readonly intent: CreateIntent
    readonly assetIds: readonly string[]
}

interface ComposeCatalog {
    readonly channels: readonly Channel[]
    readonly constraints: ReadonlyMap<string, BodyTextConstraint | null>
}

const noConstraints: ReadonlyMap<string, BodyTextConstraint | null> = new Map()

export function ComposeScreen({ onCreated }: { readonly onCreated: () => void }) {
    const { t, client, projectId, theme, connection, projectTimeZone, expireSession } = useApp()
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
    // Ref mirror of `busy` for the submit handler itself: state updates are
    // async, so a second tap in the same tick could otherwise start a
    // second upload run before the first setBusy lands.
    const submitting = useRef(false)
    const [cadence, setCadence] = useState<PendingCadence | null>(null)

    const loadCatalog = useCallback(
        async (signal: AbortSignal): Promise<ComposeCatalog> => {
            if (client === null || projectId === null) {
                return { channels: [], constraints: noConstraints }
            }
            const loaded = await listChannels(client, projectId, signal)
            const active = loaded.filter(channel => channel.state === 'active')
            // One profile read per channel, all sharing the screen's signal: a
            // tab switch cancels the whole set instead of letting it finish.
            const profiles = await Promise.all(
                active.map(async channel => {
                    try {
                        const profile = await getChannelProfile(
                            client,
                            projectId,
                            channel.id,
                            signal
                        )
                        return [channel.id, getBodyTextConstraint(profile)] as const
                    } catch (caught) {
                        if (isQueryCanceled(caught)) throw caught
                        return [channel.id, null] as const
                    }
                })
            )
            return { channels: active, constraints: new Map(profiles) }
        },
        [client, projectId]
    )
    const catalog = useCachedQuery(
        projectId === null ? null : queryKeys.channels(projectId),
        loadCatalog
    )
    const channels = catalog.data?.channels ?? null
    const constraints = catalog.data?.constraints ?? noConstraints
    const loadError =
        catalog.error === null
            ? null
            : isTimeoutError(catalog.error)
              ? t('request_timeout')
              : t('compose_load_failed')

    // Seed the selection once per project. A background revalidation must not
    // undo a choice the person made, including deselecting every channel.
    const seededProject = useRef<string | null>(null)
    useEffect(() => {
        const loaded = catalog.data
        if (loaded === undefined || projectId === null) return
        if (seededProject.current === projectId) return
        seededProject.current = projectId
        setSelected(new Set(loaded.channels.map(channel => channel.id)))
    }, [catalog.data, projectId])

    useEffect(() => {
        if (isAuthenticationError(catalog.error)) void expireSession()
    }, [catalog.error, expireSession])

    function explainPermissionDenied(canAskAgain: boolean) {
        setError(t(mediaPermissionDeniedKey(canAskAgain)))
        if (!canAskAgain) {
            Alert.alert(t('media_permission_denied_settings'), undefined, [
                { text: t('common_cancel'), style: 'cancel' },
                { text: t('media_open_settings'), onPress: () => void Linking.openSettings() },
            ])
        }
    }

    async function pickMedia() {
        try {
            // The system pickers on iOS and Android 13+ need no photo
            // library permission, so only older Android versions ask up
            // front. Launching first there keeps the picker itself from
            // ever being blocked by a prompt it does not need.
            const needsPermission =
                Platform.OS === 'android' &&
                typeof Platform.Version === 'number' &&
                Platform.Version < 33
            if (needsPermission) {
                const permission = await ImagePicker.requestMediaLibraryPermissionsAsync()
                if (!permission.granted) {
                    explainPermissionDenied(permission.canAskAgain)
                    return
                }
            }
            const result = await ImagePicker.launchImageLibraryAsync({
                mediaTypes: ['images', 'videos'],
                allowsMultipleSelection: true,
                quality: 0.85,
            })
            if (result.canceled || result.assets.length === 0) return
            setError(null)
            setMedia(current => appendPickedMedia(current, result.assets))
        } catch {
            // A launch can still fail on permission where the platform
            // wants one (older Android, limited iOS access). Ask once and
            // explain the answer instead of swallowing the failure.
            try {
                const permission = await ImagePicker.requestMediaLibraryPermissionsAsync()
                if (!permission.granted) {
                    explainPermissionDenied(permission.canAskAgain)
                } else {
                    setError(t('media_pick_failed'))
                }
            } catch {
                setError(t('media_pick_failed'))
            }
        }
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
            // A new post changes the queue, the calendar and the approvals
            // list, so the project scope goes stale for every reader.
            invalidateProjectQueries(projectId)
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
        if (submitting.current) return
        submitting.current = true
        setBusy(true)
        let uploading = true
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
            uploading = false
            await attemptCreate(intent, assetIds)
        } catch (caught) {
            if (isAuthenticationError(caught)) {
                void expireSession()
                return
            }
            setError(
                uploading && !(caught instanceof MobileApiError)
                    ? t('media_upload_failed')
                    : errorMessageFor(caught)
            )
        } finally {
            submitting.current = false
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
                        fontFamily: fontFor(500),
                        fontSize: 14,
                    }}>
                    {t('channels_label')}
                </Text>
                {catalog.isLoading ? <LoadingRow label={t('common_loading')} /> : null}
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
                                    fontFamily: fontFor(),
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
                        fontFamily: fontFor(500),
                        fontSize: 14,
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
                        fontFamily: fontFor(500),
                        fontSize: 14,
                    }}>
                    {t('media_label')}
                </Text>
                {media.length > 0 ? (
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
                        {media.map((file, index) => (
                            <View key={`${file.uri}-${index}`}>
                                {isVideoPickedMedia(file) ? (
                                    <View
                                        accessibilityLabel={file.fileName}
                                        style={{
                                            width: 84,
                                            height: 84,
                                            borderRadius: 3,
                                            backgroundColor: theme.recessed,
                                            alignItems: 'center',
                                            justifyContent: 'center',
                                        }}>
                                        <SolarIcon
                                            name="gallery"
                                            color={theme.mutedForeground}
                                            size={28}
                                        />
                                    </View>
                                ) : (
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
                                )}
                                <Pressable
                                    accessibilityRole="button"
                                    accessibilityLabel={t('media_remove')}
                                    disabled={busy}
                                    hitSlop={8}
                                    onPress={() =>
                                        setMedia(current => removePickedMediaAt(current, index))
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
                    disabled={busy}
                    onPress={() => void pickMedia()}
                />
            </View>

            {error !== null ? <ErrorBanner message={error} /> : null}
            {error === null && loadError !== null ? <ErrorBanner message={loadError} /> : null}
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
                            fontFamily: fontFor(),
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
