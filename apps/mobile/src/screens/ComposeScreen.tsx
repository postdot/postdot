import type { Channel } from '@postdot/client'
import * as Haptics from 'expo-haptics'
import { Image } from 'expo-image'
import * as ImagePicker from 'expo-image-picker'
import * as Linking from 'expo-linking'
import { useCallback, useEffect, useRef, useState } from 'react'
import {
    ActivityIndicator,
    KeyboardAvoidingView,
    Platform,
    Pressable,
    ScrollView,
    StyleSheet,
    Text,
    TextInput,
    View,
} from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { channelAvatarSource } from '../components/brand/channel-avatar-source'
import { ChannelAvatar } from '../components/brand/ChannelAvatar'
import { SolarIcon } from '../components/Icon'
import { ActionButton } from '../components/primitives/ActionButton'
import { BottomSheet } from '../components/primitives/BottomSheet'
import {
    CadenceConfirm,
    DateTimePickerFields,
    ErrorBanner,
    LoadingRow,
    Screen,
} from '../components/ui'
import {
    channelImageUrl,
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
    characterCounterState,
    composePrimaryAction,
    formatCharacterCounter,
    composeSubmitDisabled,
    formatScheduleSummary,
    resolvePreselectChannelIds,
    seedScheduleFromDay,
    tightestChannelLimit,
} from '../lib/compose-helpers'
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
import { tokenStorage } from '../lib/storage'
import {
    countGraphemes,
    findGraphemeViolation,
    getBodyTextConstraint,
    type BodyTextConstraint,
} from '../lib/text-constraints'
import { fontFor, RADIUS_SM } from '../lib/theme'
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
const MEDIA_THUMB_SIZE = 76

function nativeHaptic(run: () => Promise<void>) {
    if (process.env.EXPO_OS !== 'web') {
        void run().catch(() => undefined)
    }
}

const LAST_CHANNELS_KEY = 'postdot.compose.lastChannelIds'

export function ComposeScreen({
    onCreated,
    onClose,
    initialDate = null,
    initialChannelId = null,
}: {
    readonly onCreated: () => void
    readonly onClose: () => void
    /** `YYYY-MM-DD` sent by Calendar: the day the composer opens on. */
    readonly initialDate?: string | null
    /** The channel the composer was opened from, when the caller has one. */
    readonly initialChannelId?: string | null
}) {
    const { t, locale, client, projectId, theme, connection, projectTimeZone, expireSession } =
        useApp()
    const insets = useSafeAreaInsets()
    const isWeb = Platform.OS === 'web'
    const [selected, setSelected] = useState<ReadonlySet<string>>(new Set())
    const [title, setTitle] = useState('')
    const [showTitle, setShowTitle] = useState(false)
    const [text, setText] = useState('')
    // Calendar sends a day; the composer opens on it instead of tomorrow.
    // Seeded once, so a later project switch never rewrites a chosen time.
    const [initialSchedule] = useState(() => {
        const seeded =
            initialDate === null
                ? null
                : seedScheduleFromDay(initialDate, Date.now(), projectTimeZone)
        return {
            mode: (seeded === null ? 'now' : 'later') as ScheduleMode,
            civil: seeded ?? civilFromTimestamp(Date.now() + 24 * 3_600_000, projectTimeZone),
        }
    })
    const [mode, setMode] = useState<ScheduleMode>(initialSchedule.mode)
    const [civil, setCivil] = useState<CivilDateTime>(initialSchedule.civil)
    const [scheduleOpen, setScheduleOpen] = useState(false)
    const [draftCivil, setDraftCivil] = useState(civil)
    const [media, setMedia] = useState<readonly PickedMediaFile[]>([])
    const [uploadStatus, setUploadStatus] = useState<{
        readonly current: number
        readonly total: number
    } | null>(null)
    const [error, setError] = useState<string | null>(null)
    const [permissionSettingsNeeded, setPermissionSettingsNeeded] = useState(false)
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
        projectId === null ? null : queryKeys.composeCatalog(projectId),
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

    // The last-used selection, read once at mount. A corrupt or foreign
    // value reads as no stored selection.
    const [storedPreselect, setStoredPreselect] = useState<{
        readonly projectId: string
        readonly channelIds: readonly string[]
    } | null>(null)
    const [storedLoaded, setStoredLoaded] = useState(false)
    useEffect(() => {
        let live = true
        void (async () => {
            try {
                const raw = await tokenStorage.getItem(LAST_CHANNELS_KEY)
                if (live && raw !== null) {
                    const parsed = JSON.parse(raw) as {
                        readonly projectId?: unknown
                        readonly channelIds?: unknown
                    }
                    if (typeof parsed.projectId === 'string' && Array.isArray(parsed.channelIds)) {
                        setStoredPreselect({
                            projectId: parsed.projectId,
                            channelIds: parsed.channelIds.filter(
                                (id): id is string => typeof id === 'string'
                            ),
                        })
                    }
                }
            } catch {
                // Corrupt storage reads as no preselect.
            }
            if (live) setStoredLoaded(true)
        })()
        return () => {
            live = false
        }
    }, [])

    // Seed the selection once per project: the origin channel when named,
    // else the last-used selection for this project, else none. A
    // background revalidation must not undo a choice the person made,
    // including deselecting every channel.
    const seededProject = useRef<string | null>(null)
    useEffect(() => {
        const loaded = catalog.data
        if (loaded === undefined || projectId === null || !storedLoaded) return
        if (seededProject.current === projectId) return
        seededProject.current = projectId
        setSelected(
            new Set(
                resolvePreselectChannelIds({
                    availableIds: loaded.channels.map(channel => channel.id),
                    initialChannelId,
                    storedChannelIds:
                        storedPreselect?.projectId === projectId
                            ? storedPreselect.channelIds
                            : null,
                })
            )
        )
    }, [catalog.data, projectId, storedLoaded, storedPreselect, initialChannelId])

    useEffect(() => {
        if (isAuthenticationError(catalog.error)) void expireSession()
    }, [catalog.error, expireSession])

    function explainPermissionDenied(canAskAgain: boolean) {
        // Shown in place on every platform: an alert-only path would be a
        // silent no-op on web, so the message and its settings action live
        // in the scroll content instead.
        setError(t(mediaPermissionDeniedKey(canAskAgain)))
        setPermissionSettingsNeeded(!canAskAgain)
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
            setPermissionSettingsNeeded(false)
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
        nativeHaptic(() => Haptics.selectionAsync())
        setSelected(current => {
            const next = new Set(current)
            if (next.has(channelId)) next.delete(channelId)
            else next.add(channelId)
            return next
        })
    }

    /**
     * What the composer says after a refused save. A failure while bytes
     * were uploading names the upload itself (ADR-103 §1), never the
     * generic create failure; the specific upload refusals keep their own
     * sentences in both phases. A retry reserves fresh and re-sends, and
     * the abandoned reservation expires server-side on reconcile.
     */
    function errorMessageFor(caught: unknown, uploadingPhase = false): string {
        if (caught instanceof MobileApiError) {
            if (caught.code === 'timeout') return t('request_timeout')
            if (caught.code === 'metadata_unstrippable') return t('media_metadata_unstrippable')
            if (caught.code === 'file_too_large') return t('media_file_too_large')
            if (caught.code === 'file_type_not_allowed') return t('media_file_type_not_allowed')
        }
        if (uploadingPhase) return t('media_upload_failed')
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
            // Remember the selection that was actually used; the next
            // composer in this project opens on it.
            void tokenStorage
                .setItem(
                    LAST_CHANNELS_KEY,
                    JSON.stringify({ projectId, channelIds: [...selected] })
                )
                .catch(() => undefined)
            nativeHaptic(() => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success))
            setCadence(null)
            setDone(intent.kind === 'draft' ? 'draft' : 'posted')
            setText('')
            setTitle('')
            setShowTitle(false)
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

    async function submit(
        action: 'publish' | 'draft',
        options?: { readonly publishImmediately?: boolean }
    ) {
        if (client === null || projectId === null || connection === null) return
        setError(null)
        setPermissionSettingsNeeded(false)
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
        } else if (mode === 'later' && options?.publishImmediately !== true) {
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
            for (const [index, file] of media.entries()) {
                setUploadStatus({ current: index + 1, total: media.length })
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
            setError(errorMessageFor(caught, uploading))
        } finally {
            submitting.current = false
            setBusy(false)
            setUploadStatus(null)
        }
    }

    async function confirmCadence() {
        if (cadence === null || submitting.current) return
        submitting.current = true
        setBusy(true)
        try {
            await attemptCreate(cadence.intent, cadence.assetIds, cadence.conflict.confirmation)
        } finally {
            submitting.current = false
            setBusy(false)
        }
    }

    function publishNow() {
        // Immediate publishing is chosen deliberately from the sheet, so it
        // discards any schedule in the picker and never reads the stale
        // scheduled mode through a state update that has not landed yet.
        setScheduleOpen(false)
        setMode('now')
        void submit('publish', { publishImmediately: true })
    }

    function openSchedule() {
        setDraftCivil(civil)
        setScheduleOpen(true)
    }

    function confirmSchedule() {
        setCivil(draftCivil)
        setMode('later')
        setScheduleOpen(false)
    }

    function clearSchedule() {
        setMode('now')
        setScheduleOpen(false)
    }

    const scheduled = mode === 'later'
    const graphemeCount = countGraphemes(text)
    const tightestLimit = tightestChannelLimit(selected, constraints)
    const counterState = characterCounterState(graphemeCount, tightestLimit)
    const counterColor = counterState === 'over' ? theme.danger : theme.muted
    const counterText = formatCharacterCounter(graphemeCount, tightestLimit, locale)
    const submitDisabled = composeSubmitDisabled({
        busy,
        graphemeCount,
        selectedCount: selected.size,
        tightestLimit,
    })
    const primaryAction = composePrimaryAction(scheduled)
    const scheduleSummary = scheduled ? formatScheduleSummary(locale, civil, projectTimeZone) : null
    const titleVisible = showTitle || title.length > 0
    const uploadFraction =
        uploadStatus === null || uploadStatus.total === 0
            ? 0
            : uploadStatus.current / uploadStatus.total

    const toolbarButtonStyle = {
        width: 48,
        height: 48,
        alignItems: 'center' as const,
        justifyContent: 'center' as const,
        borderRadius: RADIUS_SM,
        borderWidth: 1,
        borderColor: theme.border,
        backgroundColor: theme.background,
    }

    const toolbar = (
        <View
            style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 8,
                paddingHorizontal: 12,
                paddingTop: 10,
                // This screen sits on the stack with no tab bar below it, so
                // the toolbar owns the bottom safe-area inset itself.
                paddingBottom: 10 + insets.bottom,
                borderTopWidth: 1,
                borderTopColor: theme.border,
                backgroundColor: theme.surface,
            }}>
            <Pressable
                accessibilityRole="button"
                accessibilityLabel={t('media_add')}
                accessibilityState={{ disabled: busy }}
                disabled={busy}
                hitSlop={6}
                onPress={() => void pickMedia()}
                style={({ pressed }) => ({
                    ...toolbarButtonStyle,
                    opacity: busy ? 0.45 : pressed ? 0.75 : 1,
                })}>
                <SolarIcon name="gallery" color={theme.ink} size={20} />
            </Pressable>
            <Pressable
                accessibilityRole="button"
                accessibilityLabel={t('schedule_label')}
                accessibilityState={{ disabled: busy, selected: scheduled }}
                disabled={busy}
                hitSlop={6}
                onPress={openSchedule}
                style={({ pressed }) => ({
                    ...toolbarButtonStyle,
                    borderColor: scheduled ? theme.action : theme.border,
                    backgroundColor: scheduled ? theme.selected : theme.background,
                    opacity: busy ? 0.45 : pressed ? 0.75 : 1,
                })}>
                <SolarIcon
                    name={scheduled ? 'calendarCheck' : 'calendar'}
                    color={theme.ink}
                    size={20}
                />
            </Pressable>
            <Text
                accessibilityLabel={counterText}
                style={{
                    color: counterColor,
                    fontFamily: fontFor(500),
                    fontSize: 13,
                    fontVariant: ['tabular-nums'],
                    minWidth: 36,
                }}>
                {counterText}
            </Text>
            <View style={{ flex: 1 }} />
            <ActionButton
                testID="compose-primary-action"
                label={
                    primaryAction === 'publish'
                        ? t('compose_schedule_submit')
                        : t('compose_save_draft')
                }
                disabled={submitDisabled}
                loading={busy}
                onPress={() => void submit(primaryAction)}
                style={{ minHeight: 44, paddingHorizontal: 16, flexShrink: 1 }}
            />
        </View>
    )

    return (
        <Screen>
            {/* Compose is its own stack route, so it carries its own header
                and top inset instead of the shell's top bar. */}
            <View
                style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 4,
                    minHeight: 52,
                    paddingTop: insets.top,
                    paddingHorizontal: 4,
                    backgroundColor: theme.background,
                    borderBottomWidth: StyleSheet.hairlineWidth,
                    borderBottomColor: theme.border,
                }}>
                <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={t('common_close')}
                    onPress={onClose}
                    hitSlop={4}
                    style={({ pressed }) => ({
                        width: 48,
                        height: 48,
                        alignItems: 'center',
                        justifyContent: 'center',
                        borderRadius: RADIUS_SM,
                        opacity: pressed ? 0.6 : 1,
                    })}>
                    <SolarIcon name="close" color={theme.ink} size={22} />
                </Pressable>
                <Text
                    accessibilityRole="header"
                    style={{
                        flex: 1,
                        color: theme.ink,
                        fontFamily: fontFor(600),
                        fontSize: 17,
                    }}>
                    {t('nav_compose')}
                </Text>
            </View>
            {/* The docked toolbar lives inside the avoiding view, so the
                scroll area shrinks above the keyboard instead of hiding
                behind a floating bar. On Android the window resize mode
                does the shrinking, so no behavior is needed there. */}
            <KeyboardAvoidingView
                style={{ flex: 1 }}
                behavior={Platform.OS === 'ios' ? 'padding' : undefined}
                keyboardVerticalOffset={0}>
                <View style={{ flex: 1 }}>
                    <ScrollView
                        contentContainerStyle={{ padding: 16, paddingBottom: 24, gap: 20 }}
                        keyboardShouldPersistTaps="handled"
                        showsVerticalScrollIndicator={false}>
                        <View style={{ gap: 8 }}>
                            <Text
                                style={{
                                    color: theme.muted,
                                    fontFamily: fontFor(500),
                                    fontSize: 13,
                                }}>
                                {t('channels_label')}
                            </Text>
                            {catalog.isLoading ? <LoadingRow label={t('common_loading')} /> : null}
                            <ScrollView
                                horizontal
                                showsHorizontalScrollIndicator={false}
                                style={{ marginHorizontal: -16 }}
                                contentContainerStyle={{
                                    gap: 10,
                                    paddingHorizontal: 16,
                                    alignItems: 'center',
                                }}>
                                {(channels ?? []).map(channel => {
                                    const isSelected = selected.has(channel.id)
                                    return (
                                        <Pressable
                                            key={channel.id}
                                            accessibilityRole="checkbox"
                                            accessibilityLabel={channel.name}
                                            accessibilityState={{ checked: isSelected }}
                                            onPress={() => toggleChannel(channel.id)}
                                            style={({ pressed }) => ({
                                                minWidth: 44,
                                                minHeight: 44,
                                                alignItems: 'center',
                                                justifyContent: 'center',
                                                opacity: isSelected
                                                    ? pressed
                                                        ? 0.85
                                                        : 1
                                                    : pressed
                                                      ? 0.55
                                                      : 0.4,
                                            })}>
                                            <View
                                                style={{
                                                    padding: 2,
                                                    borderWidth: 2,
                                                    borderColor: isSelected
                                                        ? theme.accent
                                                        : 'transparent',
                                                    borderRadius: RADIUS_SM + 4,
                                                }}>
                                                <ChannelAvatar
                                                    name={channel.name}
                                                    imageSource={channelAvatarSource({
                                                        channelId: channel.id,
                                                        imageUrl: channelImageUrl(channel),
                                                        serverUrl: connection?.serverUrl ?? null,
                                                        credentials:
                                                            connection?.credentials ?? null,
                                                    })}
                                                    profileId={channel.profileId}
                                                    size={40}
                                                    showBadge
                                                    backgroundColor={theme.recessed}
                                                    foregroundColor={theme.ink}
                                                />
                                            </View>
                                        </Pressable>
                                    )
                                })}
                            </ScrollView>
                        </View>

                        <View style={{ gap: 12 }}>
                            {titleVisible ? (
                                <TextInput
                                    testID="compose-title"
                                    accessibilityLabel={t('compose_title_label')}
                                    value={title}
                                    onChangeText={setTitle}
                                    placeholder={t('compose_title_label')}
                                    placeholderTextColor={theme.muted}
                                    autoCapitalize="sentences"
                                    autoCorrect={false}
                                    style={{
                                        color: theme.ink,
                                        fontFamily: fontFor(600),
                                        fontSize: 20,
                                        minHeight: 44,
                                        paddingVertical: 4,
                                    }}
                                />
                            ) : null}
                            <TextInput
                                testID="compose-text"
                                accessibilityLabel={t('compose_text_label')}
                                value={text}
                                onChangeText={setText}
                                placeholder={t('compose_placeholder_text')}
                                placeholderTextColor={theme.muted}
                                multiline
                                autoCapitalize="sentences"
                                autoCorrect={false}
                                style={{
                                    color: theme.ink,
                                    fontFamily: fontFor(),
                                    fontSize: 17,
                                    lineHeight: 24,
                                    minHeight: 168,
                                    textAlignVertical: 'top',
                                    paddingVertical: 4,
                                }}
                            />
                            <View
                                style={{
                                    flexDirection: 'row',
                                    alignItems: 'center',
                                    justifyContent: 'flex-end',
                                    gap: 12,
                                }}>
                                {title.length === 0 ? (
                                    <Pressable
                                        accessibilityRole="button"
                                        accessibilityLabel={
                                            showTitle
                                                ? t('compose_hide_title')
                                                : t('compose_add_title')
                                        }
                                        accessibilityState={{ expanded: showTitle }}
                                        hitSlop={8}
                                        onPress={() => setShowTitle(current => !current)}
                                        style={({ pressed }) => ({
                                            flexDirection: 'row',
                                            alignItems: 'center',
                                            gap: 6,
                                            minHeight: 44,
                                            paddingHorizontal: 4,
                                            opacity: pressed ? 0.7 : 1,
                                        })}>
                                        <SolarIcon name="pen" color={theme.muted} size={15} />
                                        <Text
                                            style={{
                                                color: theme.muted,
                                                fontFamily: fontFor(500),
                                                fontSize: 13,
                                            }}>
                                            {showTitle
                                                ? t('compose_hide_title')
                                                : t('compose_add_title')}
                                        </Text>
                                    </Pressable>
                                ) : null}
                            </View>
                        </View>

                        {media.length > 0 ? (
                            <View style={{ gap: 8 }}>
                                <ScrollView
                                    horizontal
                                    showsHorizontalScrollIndicator={false}
                                    contentContainerStyle={{ gap: 10, paddingEnd: 4 }}>
                                    {media.map((file, index) => {
                                        const isVideo = isVideoPickedMedia(file)
                                        return (
                                            <View
                                                key={`${file.uri}-${index}`}
                                                {...(isVideo
                                                    ? {
                                                          accessible: true,
                                                          accessibilityLabel: file.fileName,
                                                      }
                                                    : {})}
                                                style={{
                                                    width: MEDIA_THUMB_SIZE,
                                                    height: MEDIA_THUMB_SIZE,
                                                    borderRadius: RADIUS_SM,
                                                    borderCurve: 'continuous',
                                                    borderWidth: 1,
                                                    borderColor: theme.border,
                                                    backgroundColor: theme.recessed,
                                                    overflow: 'hidden',
                                                    alignItems: 'center',
                                                    justifyContent: 'center',
                                                }}>
                                                {isVideo ? (
                                                    <SolarIcon
                                                        name="gallery"
                                                        color={theme.muted}
                                                        size={28}
                                                    />
                                                ) : (
                                                    <Image
                                                        source={{ uri: file.uri }}
                                                        accessibilityLabel={file.fileName}
                                                        cachePolicy="memory-disk"
                                                        contentFit="cover"
                                                        style={{
                                                            width: MEDIA_THUMB_SIZE,
                                                            height: MEDIA_THUMB_SIZE,
                                                        }}
                                                    />
                                                )}
                                                {isVideo ? (
                                                    <View
                                                        style={{
                                                            position: 'absolute',
                                                            start: 6,
                                                            bottom: 6,
                                                            flexDirection: 'row',
                                                            alignItems: 'center',
                                                            gap: 4,
                                                            paddingHorizontal: 7,
                                                            paddingVertical: 3,
                                                            borderRadius: 2,
                                                            backgroundColor: 'rgba(0, 0, 0, 0.65)',
                                                        }}>
                                                        <SolarIcon
                                                            name="gallery"
                                                            color="#ffffff"
                                                            size={11}
                                                        />
                                                        <Text
                                                            style={{
                                                                color: '#ffffff',
                                                                fontFamily: fontFor(600),
                                                                fontSize: 10,
                                                            }}>
                                                            {t('compose_video_badge')}
                                                        </Text>
                                                    </View>
                                                ) : null}
                                                <Pressable
                                                    accessibilityRole="button"
                                                    accessibilityLabel={t('media_remove')}
                                                    disabled={busy}
                                                    hitSlop={4}
                                                    onPress={() =>
                                                        setMedia(current =>
                                                            removePickedMediaAt(current, index)
                                                        )
                                                    }
                                                    style={({ pressed }) => ({
                                                        position: 'absolute',
                                                        top: 5,
                                                        end: 5,
                                                        width: 40,
                                                        height: 40,
                                                        borderRadius: RADIUS_SM,
                                                        backgroundColor: 'rgba(0, 0, 0, 0.55)',
                                                        alignItems: 'center',
                                                        justifyContent: 'center',
                                                        opacity: busy ? 0.45 : pressed ? 0.8 : 1,
                                                    })}>
                                                    <SolarIcon
                                                        name="close"
                                                        color="#ffffff"
                                                        size={16}
                                                    />
                                                </Pressable>
                                            </View>
                                        )
                                    })}
                                </ScrollView>
                                {uploadStatus !== null ? (
                                    <View style={{ gap: 6 }}>
                                        <View
                                            style={{
                                                flexDirection: 'row',
                                                alignItems: 'center',
                                                gap: 8,
                                            }}>
                                            <ActivityIndicator color={theme.action} size="small" />
                                            <Text
                                                accessibilityLiveRegion="polite"
                                                style={{
                                                    color: theme.muted,
                                                    fontFamily: fontFor(500),
                                                    fontSize: 13,
                                                    fontVariant: ['tabular-nums'],
                                                }}>
                                                {`${t('compose_uploading')} ${uploadStatus.current}/${uploadStatus.total}`}
                                            </Text>
                                        </View>
                                        <View
                                            style={{
                                                height: 4,
                                                borderRadius: 2,
                                                backgroundColor: theme.recessed,
                                                overflow: 'hidden',
                                            }}>
                                            <View
                                                style={{
                                                    width: `${Math.round(uploadFraction * 100)}%`,
                                                    height: 4,
                                                    borderRadius: 2,
                                                    backgroundColor: theme.action,
                                                }}
                                            />
                                        </View>
                                    </View>
                                ) : null}
                            </View>
                        ) : null}

                        {error !== null ? <ErrorBanner message={error} /> : null}
                        {permissionSettingsNeeded && !isWeb ? (
                            <ActionButton
                                label={t('media_open_settings')}
                                variant="secondary"
                                onPress={() => void Linking.openSettings()}
                            />
                        ) : null}
                        {error === null && loadError !== null ? (
                            <ErrorBanner
                                message={loadError}
                                onRetry={() => void catalog.refresh()}
                            />
                        ) : null}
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
                                        color: theme.ink,
                                        fontFamily: fontFor(),
                                        fontSize: 14,
                                    }}>
                                    {done === 'draft' ? t('compose_draft_done') : t('compose_done')}
                                </Text>
                                <ActionButton
                                    label={t('nav_queue')}
                                    variant="secondary"
                                    onPress={onCreated}
                                />
                            </View>
                        ) : null}
                    </ScrollView>

                    {scheduled && scheduleSummary !== null ? (
                        <View
                            style={{
                                flexDirection: 'row',
                                alignItems: 'center',
                                gap: 8,
                                paddingHorizontal: 16,
                                paddingTop: 10,
                            }}>
                            <Pressable
                                accessibilityRole="button"
                                accessibilityLabel={`${t('pub_scheduled_for')}: ${scheduleSummary}`}
                                accessibilityState={{ disabled: busy }}
                                disabled={busy}
                                hitSlop={6}
                                onPress={openSchedule}
                                style={({ pressed }) => ({
                                    flexDirection: 'row',
                                    alignItems: 'center',
                                    gap: 7,
                                    minHeight: 48,
                                    paddingHorizontal: 12,
                                    borderRadius: RADIUS_SM,
                                    borderCurve: 'continuous',
                                    borderWidth: 1,
                                    borderColor: theme.border,
                                    backgroundColor: theme.recessed,
                                    opacity: busy ? 0.45 : pressed ? 0.8 : 1,
                                })}>
                                <SolarIcon name="calendarCheck" color={theme.ink} size={15} />
                                <Text
                                    style={{
                                        color: theme.ink,
                                        fontFamily: fontFor(500),
                                        fontSize: 13,
                                        fontVariant: ['tabular-nums'],
                                    }}>
                                    {scheduleSummary}
                                </Text>
                            </Pressable>
                            <Pressable
                                accessibilityRole="button"
                                accessibilityLabel={t('compose_clear_schedule')}
                                accessibilityState={{ disabled: busy }}
                                disabled={busy}
                                hitSlop={8}
                                onPress={() => setMode('now')}
                                style={({ pressed }) => ({
                                    width: 48,
                                    height: 48,
                                    borderRadius: RADIUS_SM,
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                    opacity: busy ? 0.45 : pressed ? 0.7 : 1,
                                })}>
                                <SolarIcon name="close" color={theme.muted} size={16} />
                            </Pressable>
                        </View>
                    ) : null}

                    {toolbar}
                </View>
            </KeyboardAvoidingView>

            <BottomSheet
                visible={scheduleOpen}
                onClose={() => setScheduleOpen(false)}
                title={t('schedule_label')}>
                <DateTimePickerFields civil={draftCivil} onChange={setDraftCivil} disabled={busy} />
                <ActionButton label={t('picker_done')} onPress={confirmSchedule} />
                <ActionButton
                    label={t('schedule_now')}
                    variant="secondary"
                    disabled={submitDisabled}
                    onPress={publishNow}
                />
                {scheduled ? (
                    <ActionButton
                        label={t('compose_clear_schedule')}
                        variant="ghost"
                        onPress={clearSchedule}
                    />
                ) : null}
            </BottomSheet>
        </Screen>
    )
}
