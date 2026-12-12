import type { PublicationEditorState } from '@postdot/client'
import DateTimePicker from '@react-native-community/datetimepicker'
import * as Clipboard from 'expo-clipboard'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
    AccessibilityInfo,
    findNodeHandle,
    Image,
    KeyboardAvoidingView,
    Linking,
    Modal,
    Platform,
    Pressable,
    ScrollView,
    Text,
    View,
} from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'

import { SolarIcon } from '../components/Icon'
import {
    AppButton,
    CadenceConfirm,
    ErrorBanner,
    LoadingRow,
    MutedText,
    StateChip,
    TextField,
} from '../components/ui'
import {
    cancelPublication,
    getPublicationEditor,
    isAuthenticationError,
    isCadenceConflict,
    isTimeoutError,
    lifecycleErrorKind,
    mediaThumbnailSource,
    normalizePublishedUrl,
    publishManualPublication,
    reschedulePublication,
    retryPublication,
    undoManualPublication,
    type CadenceConflictError,
    type MobileCredentials,
} from '../lib/api'
import { getZonedDateTimeParts } from '../lib/date-time'
import {
    civilFromPickerDate,
    civilFromWebInput,
    formatCivilDate,
    formatCivilTime,
    formatScheduledDateTime,
    localeTag,
    pickerDateFromCivil,
    scheduleErrorKey,
    timestampFromCivil,
    type CivilDateTime,
} from '../lib/dates'
import type { MessageKey } from '../lib/i18n'
import {
    channelMediaAssetIds,
    channelVersionText,
    platformLabel,
    publicationActionFlags,
} from '../lib/publication-detail'
import { deliveredAt, type QueuePublication } from '../lib/queue'
import { useApp } from '../lib/state'
import { radius } from '../lib/theme'

const stateKeys: Record<string, MessageKey> = {
    draft: 'state_draft',
    scheduled: 'state_scheduled',
    ready: 'state_ready',
    publishing: 'state_publishing',
    published: 'state_published',
    failed: 'state_failed',
    ambiguous: 'state_ambiguous',
    cancelled: 'state_cancelled',
}

type ActionKind = 'publish' | 'undo' | 'retry' | 'reschedule' | 'cancel'

type CivilParts = CivilDateTime

function pad(part: number): string {
    return String(part).padStart(2, '0')
}

function initialCivil(timestamp: number | null, timeZone: string): CivilParts {
    const parts = getZonedDateTimeParts(timestamp ?? Date.now() + 24 * 3_600_000, timeZone)
    return {
        year: parts.year,
        month: parts.month,
        day: parts.day,
        hour: parts.hour,
        minute: parts.minute,
    }
}

/**
 * Bottom sheet for one publication: the full channel text to copy by hand,
 * its media, and the actions its state allows. Parents key it by publication
 * id, so opening another publication starts from a clean sheet.
 */
export function PublicationSheet({
    item,
    onClose,
    onChanged,
}: {
    readonly item: QueuePublication
    readonly onClose: () => void
    readonly onChanged: () => Promise<boolean>
}) {
    const { t, theme, client, projectId, connection, locale, projectTimeZone, expireSession } =
        useApp()
    const [editor, setEditor] = useState<PublicationEditorState | null>(null)
    const [loadState, setLoadState] = useState<'loading' | 'ready' | 'failed' | 'timeout'>(
        'loading'
    )
    const [busy, setBusy] = useState<ActionKind | null>(null)
    const busyRef = useRef(false)
    const sheetHandleRef = useRef<number | null>(null)
    const [listRefreshFailed, setListRefreshFailed] = useState(false)
    const [actionError, setActionError] = useState<MessageKey | null>(null)
    const [notice, setNotice] = useState<MessageKey | null>(null)
    const [copied, setCopied] = useState(false)
    const [publishedUrl, setPublishedUrl] = useState('')
    const [publishConfirmOpen, setPublishConfirmOpen] = useState(false)
    const [cancelConfirmOpen, setCancelConfirmOpen] = useState(false)
    const [rescheduleOpen, setRescheduleOpen] = useState(false)
    const [cadence, setCadence] = useState<{
        readonly kind: 'retry' | 'reschedule'
        readonly conflict: CadenceConflictError
    } | null>(null)
    const [civil, setCivil] = useState<CivilParts>(() =>
        initialCivil(item.scheduledAt, projectTimeZone)
    )
    const [pickerMode, setPickerMode] = useState<'date' | 'time' | null>(null)
    const [webDate, setWebDate] = useState('')
    const [webTime, setWebTime] = useState('')
    const [scheduleError, setScheduleError] = useState<MessageKey | null>(null)

    const loadEditor = useCallback(
        async (showLoading = true) => {
            if (client === null || projectId === null) return
            if (showLoading) setLoadState('loading')
            try {
                setEditor(await getPublicationEditor(client, projectId, item.id))
                setCopied(false)
                setLoadState('ready')
            } catch (caught) {
                if (isAuthenticationError(caught)) {
                    void expireSession()
                    return
                }
                setLoadState(isTimeoutError(caught) ? 'timeout' : 'failed')
            }
        },
        [client, projectId, item.id, expireSession]
    )

    useEffect(() => {
        void loadEditor()
    }, [loadEditor])

    useEffect(() => {
        const handle = sheetHandleRef.current
        if (handle !== null) AccessibilityInfo.setAccessibilityFocus(handle)
    }, [])

    const announce = useCallback(
        (key: MessageKey) => {
            AccessibilityInfo.announceForAccessibility(t(key))
        },
        [t]
    )

    /**
     * After a successful action the sheet snapshot is stale, so reload it,
     * then refresh the list behind it. A list refresh that fails is named
     * inside the sheet, where the person can see it past the modal.
     */
    const refreshAfterAction = useCallback(async (): Promise<void> => {
        await loadEditor(false)
        let refreshed = false
        try {
            refreshed = await onChanged()
        } catch {
            refreshed = false
        }
        setListRefreshFailed(!refreshed)
        if (!refreshed) announce('pub_list_refresh_failed')
    }, [loadEditor, onChanged, announce])

    const text = useMemo(() => (editor === null ? null : channelVersionText(editor)), [editor])
    const mediaIds = useMemo(() => (editor === null ? [] : channelMediaAssetIds(editor)), [editor])
    const flags = publicationActionFlags(item, text !== null && text.body.length > 0)

    const failWith = useCallback(
        (caught: unknown): boolean => {
            if (isAuthenticationError(caught)) {
                void expireSession()
                return true
            }
            const kind = lifecycleErrorKind(caught)
            const key: MessageKey =
                kind === 'forbidden'
                    ? 'pub_no_permission'
                    : kind === 'changed'
                      ? 'pub_changed'
                      : kind === 'invalidUrl'
                        ? 'pub_url_invalid'
                        : kind === 'timeout'
                          ? 'request_timeout'
                          : 'pub_action_failed'
            setActionError(key)
            announce(key)
            // The publication moved underneath this sheet: reload it and the list.
            if (kind === 'changed') void refreshAfterAction()
            return false
        },
        [expireSession, announce, refreshAfterAction]
    )

    function beginAction(kind: ActionKind): boolean {
        if (client === null || projectId === null || busyRef.current) return false
        busyRef.current = true
        setBusy(kind)
        setActionError(null)
        setNotice(null)
        setCopied(false)
        setListRefreshFailed(false)
        return true
    }

    function endAction(): void {
        busyRef.current = false
        setBusy(null)
    }

    function handleClose(): void {
        if (!busyRef.current) onClose()
    }

    async function runAction(
        kind: ActionKind,
        action: () => Promise<unknown>,
        successKey: MessageKey,
        afterSuccess?: () => Promise<void> | void
    ): Promise<boolean> {
        if (!beginAction(kind)) return false
        try {
            await action()
            setNotice(successKey)
            announce(successKey)
            await refreshAfterAction()
            if (afterSuccess !== undefined) await afterSuccess()
            return true
        } catch (caught) {
            failWith(caught)
            return false
        } finally {
            endAction()
        }
    }

    async function copyText() {
        if (text === null || busyRef.current) return
        setNotice(null)
        setActionError(null)
        try {
            if (!(await Clipboard.setStringAsync(text.body))) throw new Error('clipboard')
            setCopied(true)
            announce('pub_copied')
        } catch {
            setActionError('pub_copy_failed')
            announce('pub_copy_failed')
        }
    }

    async function doPublish() {
        if (publishedUrl.trim().length > 0 && normalizePublishedUrl(publishedUrl) === null) {
            setActionError('pub_url_invalid')
            announce('pub_url_invalid')
            return
        }
        const ok = await runAction(
            'publish',
            () => publishManualPublication(client!, projectId!, item.id, publishedUrl),
            'pub_marked_published'
        )
        if (ok) {
            setPublishedUrl('')
            setPublishConfirmOpen(false)
        }
    }

    async function doUndo() {
        await runAction(
            'undo',
            () => undoManualPublication(client!, projectId!, item.id),
            'pub_publish_undone'
        )
    }

    async function doRetry(cadenceConfirmation?: string) {
        if (!beginAction('retry')) return
        try {
            await retryPublication(client!, projectId!, item.id, cadenceConfirmation)
            setCadence(null)
            setNotice('pub_retry_done')
            announce('pub_retry_done')
            await refreshAfterAction()
        } catch (caught) {
            if (isCadenceConflict(caught)) {
                setCadence({ kind: 'retry', conflict: caught })
            } else {
                failWith(caught)
            }
        } finally {
            endAction()
        }
    }

    function openReschedule() {
        const next = initialCivil(item.scheduledAt, projectTimeZone)
        setCivil(next)
        setWebDate(`${next.year}-${pad(next.month)}-${pad(next.day)}`)
        setWebTime(`${pad(next.hour)}:${pad(next.minute)}`)
        setScheduleError(null)
        setNotice(null)
        setCopied(false)
        setListRefreshFailed(false)
        setRescheduleOpen(true)
    }

    function civilFromPickers(): CivilParts {
        if (Platform.OS === 'web') return civilFromWebInput(webDate, webTime, civil)
        return civil
    }

    async function doReschedule(cadenceConfirmation?: string) {
        if (client === null || projectId === null || busyRef.current) return
        if (cadenceConfirmation === undefined) {
            const parsed = timestampFromCivil(civilFromPickers(), projectTimeZone)
            if (typeof parsed !== 'number') {
                setScheduleError(scheduleErrorKey(parsed))
                return
            }
            if (parsed <= Date.now()) {
                setScheduleError('schedule_error_past')
                return
            }
            await rescheduleAt(parsed)
            return
        }
        await rescheduleAt(undefined, cadenceConfirmation)
    }

    async function rescheduleAt(scheduledAt?: number, cadenceConfirmation?: string) {
        const parts = civilFromPickers()
        const target =
            scheduledAt ??
            (() => {
                const parsed = timestampFromCivil(parts, projectTimeZone)
                return typeof parsed === 'number' ? parsed : null
            })()
        if (target === null) {
            setScheduleError('schedule_error_invalid')
            return
        }
        if (!beginAction('reschedule')) return
        setScheduleError(null)
        try {
            await reschedulePublication(client!, projectId!, item.id, target, cadenceConfirmation)
            setCadence(null)
            setNotice('pub_rescheduled')
            announce('pub_rescheduled')
            await refreshAfterAction()
        } catch (caught) {
            if (isCadenceConflict(caught)) {
                setCadence({ kind: 'reschedule', conflict: caught })
            } else {
                failWith(caught)
            }
        } finally {
            endAction()
        }
    }

    async function doCancel() {
        await runAction(
            'cancel',
            () => cancelPublication(client!, projectId!, item.id),
            'pub_cancelled',
            onClose
        )
    }

    const stateKey = stateKeys[item.state] ?? 'state_draft'
    const stateTone =
        item.state === 'published'
            ? theme.published
            : item.state === 'failed' || item.state === 'ambiguous'
              ? theme.failed
              : item.state === 'scheduled' || item.state === 'ready' || item.state === 'publishing'
                ? theme.queued
                : theme.draft
    const channelName = editor?.channel.name ?? item.channelName
    const platform = editor === null ? null : platformLabel(editor.channel.profileId)
    const subtitle = [
        platform,
        t(item.deliveryMode === 'manual' ? 'pub_delivery_manual' : 'pub_delivery_automatic'),
    ]
        .filter((part): part is string => part !== null)
        .join(' · ')
    const postTitle = editor?.post.title ?? item.postTitle
    const pickerDate = pickerDateFromCivil(civil)
    const dateLabel = formatCivilDate(locale, civil, projectTimeZone)
    const timeLabel = formatCivilTime(locale, civil, projectTimeZone)
    const shownAt = deliveredAt(item)
    const externalUrl =
        item.externalUrl !== null && item.externalUrl.length > 0
            ? normalizePublishedUrl(item.externalUrl)
            : null

    function onPickerChange(event: { readonly type: string }, selected?: Date) {
        if (event.type === 'dismissed' || selected === undefined) {
            setPickerMode(null)
            return
        }
        const picked = civilFromPickerDate(selected)
        if (pickerMode === 'date') {
            setCivil(current => ({
                ...current,
                year: picked.year,
                month: picked.month,
                day: picked.day,
            }))
        } else {
            setCivil(current => ({
                ...current,
                hour: picked.hour,
                minute: picked.minute,
            }))
        }
        setPickerMode(null)
    }

    async function openExternalUrl(url: string): Promise<void> {
        setActionError(null)
        setNotice(null)
        try {
            await Linking.openURL(url)
        } catch {
            setActionError('pub_link_open_failed')
            announce('pub_link_open_failed')
        }
    }

    return (
        <Modal transparent animationType="slide" onRequestClose={handleClose}>
            <KeyboardAvoidingView
                style={{ flex: 1, justifyContent: 'flex-end' }}
                behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
                <Pressable
                    accessible={false}
                    accessibilityRole="button"
                    accessibilityLabel={`${t('common_close')}: ${channelName}`}
                    onPress={handleClose}
                    style={{
                        position: 'absolute',
                        top: 0,
                        right: 0,
                        bottom: 0,
                        left: 0,
                        backgroundColor: 'rgba(0, 0, 0, 0.4)',
                    }}
                />
                <SafeAreaView
                    ref={node => {
                        sheetHandleRef.current = node === null ? null : findNodeHandle(node)
                    }}
                    accessibilityViewIsModal
                    edges={['bottom']}
                    style={{
                        backgroundColor: theme.raised,
                        borderTopWidth: 1,
                        borderTopLeftRadius: radius,
                        borderTopRightRadius: radius,
                        borderColor: theme.border,
                        maxHeight: '92%',
                    }}>
                    <ScrollView
                        keyboardShouldPersistTaps="handled"
                        contentContainerStyle={{ padding: 16, paddingBottom: 24, gap: 14 }}>
                        <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 12 }}>
                            <SolarIcon name="layers" color={theme.foreground} size={22} />
                            <View style={{ flex: 1, minWidth: 0 }}>
                                <Text
                                    accessibilityRole="header"
                                    numberOfLines={2}
                                    style={{
                                        color: theme.foreground,
                                        fontFamily: 'HostGrotesk',
                                        fontSize: 17,
                                        fontWeight: '600',
                                    }}>
                                    {channelName}
                                </Text>
                                <Text
                                    style={{
                                        color: theme.mutedForeground,
                                        fontFamily: 'HostGrotesk',
                                        fontSize: 13,
                                    }}>
                                    {subtitle}
                                </Text>
                            </View>
                            <Pressable
                                accessibilityRole="button"
                                accessibilityLabel={t('common_close')}
                                accessibilityState={{ disabled: busy !== null }}
                                disabled={busy !== null}
                                onPress={handleClose}
                                hitSlop={6}
                                style={{
                                    minWidth: 44,
                                    minHeight: 44,
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                }}>
                                <SolarIcon name="close" color={theme.foreground} size={22} />
                            </Pressable>
                        </View>

                        {postTitle !== null && postTitle.length > 0 ? (
                            <Text
                                style={{
                                    color: theme.foreground,
                                    fontFamily: 'HostGrotesk',
                                    fontSize: 16,
                                    fontWeight: '600',
                                }}>
                                {postTitle}
                            </Text>
                        ) : null}

                        <View
                            style={{
                                flexDirection: 'row',
                                alignItems: 'center',
                                gap: 8,
                                flexWrap: 'wrap',
                            }}>
                            <StateChip label={t(stateKey)} color={stateTone} />
                            {flags.needsReview &&
                            item.state !== 'published' &&
                            item.state !== 'cancelled' ? (
                                <StateChip label={t('review_required')} color={theme.attention} />
                            ) : null}
                            {shownAt !== null ? (
                                <MutedText>
                                    {`${t(item.state === 'published' ? 'pub_published_on' : 'pub_scheduled_for')} ${formatScheduledDateTime(locale, shownAt, projectTimeZone)}`}
                                </MutedText>
                            ) : null}
                        </View>

                        {item.errorMessage !== null && item.errorMessage.length > 0 ? (
                            <Text
                                style={{
                                    color: theme.destructive,
                                    fontFamily: 'HostGrotesk',
                                    fontSize: 13,
                                }}>
                                {item.errorMessage}
                            </Text>
                        ) : null}

                        {externalUrl !== null ? (
                            <Pressable
                                accessibilityRole="link"
                                accessibilityLabel={externalUrl}
                                onPress={() => void openExternalUrl(externalUrl)}
                                style={{ minHeight: 44, justifyContent: 'center' }}>
                                <Text
                                    numberOfLines={2}
                                    style={{
                                        color: theme.link,
                                        fontFamily: 'HostGrotesk',
                                        fontSize: 14,
                                    }}>
                                    {item.externalUrl}
                                </Text>
                            </Pressable>
                        ) : item.externalUrl !== null && item.externalUrl.length > 0 ? (
                            <Text
                                numberOfLines={2}
                                style={{
                                    color: theme.mutedForeground,
                                    fontFamily: 'HostGrotesk',
                                    fontSize: 14,
                                }}>
                                {item.externalUrl}
                            </Text>
                        ) : null}

                        {actionError !== null ? <ErrorBanner message={t(actionError)} /> : null}
                        {listRefreshFailed ? (
                            <ErrorBanner message={t('pub_list_refresh_failed')} />
                        ) : null}
                        {notice !== null ? (
                            <Text
                                accessibilityLiveRegion="polite"
                                style={{
                                    color: theme.published,
                                    fontFamily: 'HostGrotesk',
                                    fontSize: 14,
                                }}>
                                {t(notice)}
                            </Text>
                        ) : null}

                        {loadState === 'loading' ? (
                            <LoadingRow label={t('common_loading')} />
                        ) : null}
                        {loadState === 'failed' || loadState === 'timeout' ? (
                            <ErrorBanner
                                message={
                                    loadState === 'timeout'
                                        ? t('request_timeout')
                                        : t('pub_detail_load_failed')
                                }
                                onRetry={() => void loadEditor()}
                            />
                        ) : null}

                        {editor !== null && text !== null ? (
                            <>
                                {text.body.length > 0 || text.headline.length > 0 ? (
                                    <View style={{ gap: 8 }}>
                                        <Text
                                            accessibilityRole="header"
                                            style={{
                                                color: theme.foreground,
                                                fontFamily: 'HostGrotesk',
                                                fontSize: 15,
                                                fontWeight: '600',
                                            }}>
                                            {t('pub_channel_text')}
                                        </Text>
                                        {text.headline.length > 0 ? (
                                            <Text
                                                style={{
                                                    color: theme.foreground,
                                                    fontFamily: 'HostGrotesk',
                                                    fontSize: 15,
                                                    fontWeight: '600',
                                                }}>
                                                {text.headline}
                                            </Text>
                                        ) : null}
                                        {text.body.length > 0 ? (
                                            <Text
                                                selectable
                                                style={{
                                                    color: theme.foreground,
                                                    fontFamily: 'HostGrotesk',
                                                    fontSize: 15,
                                                    lineHeight: 21,
                                                }}>
                                                {text.body}
                                            </Text>
                                        ) : null}
                                    </View>
                                ) : null}

                                {flags.canCopyText ? (
                                    <View
                                        style={{
                                            flexDirection: 'row',
                                            alignItems: 'center',
                                            gap: 10,
                                            flexWrap: 'wrap',
                                        }}>
                                        <AppButton
                                            label={t('pub_copy_text')}
                                            variant="secondary"
                                            icon="copy"
                                            disabled={busy !== null}
                                            onPress={() => void copyText()}
                                        />
                                        {copied ? (
                                            <Text
                                                accessibilityLiveRegion="polite"
                                                style={{
                                                    color: theme.published,
                                                    fontFamily: 'HostGrotesk',
                                                    fontSize: 14,
                                                }}>
                                                {t('pub_copied')}
                                            </Text>
                                        ) : null}
                                    </View>
                                ) : null}

                                {mediaIds.length > 0 &&
                                connection !== null &&
                                projectId !== null ? (
                                    <View style={{ gap: 8 }}>
                                        <Text
                                            accessibilityRole="header"
                                            style={{
                                                color: theme.foreground,
                                                fontFamily: 'HostGrotesk',
                                                fontSize: 15,
                                                fontWeight: '600',
                                            }}>
                                            {t('media_label')}
                                        </Text>
                                        <View
                                            style={{
                                                flexDirection: 'row',
                                                flexWrap: 'wrap',
                                                gap: 8,
                                            }}>
                                            {mediaIds.map((assetId, index) => (
                                                <MediaThumbnail
                                                    key={assetId}
                                                    assetId={assetId}
                                                    index={index}
                                                    serverUrl={connection.serverUrl}
                                                    credentials={connection.credentials}
                                                    projectId={projectId}
                                                />
                                            ))}
                                        </View>
                                    </View>
                                ) : null}
                            </>
                        ) : null}

                        {flags.canMarkPublished ? (
                            <View style={{ gap: 10 }}>
                                <TextField
                                    label={t('pub_published_url_label')}
                                    value={publishedUrl}
                                    onChangeText={value => {
                                        setPublishedUrl(value)
                                        if (actionError === 'pub_url_invalid') {
                                            setActionError(null)
                                        }
                                    }}
                                    editable={busy === null}
                                    keyboardType="url"
                                    placeholder="https://…"
                                    autoCapitalize="none"
                                />
                                {publishConfirmOpen && flags.needsMarkConfirm ? (
                                    <>
                                        <Text
                                            style={{
                                                color: theme.foreground,
                                                fontFamily: 'HostGrotesk',
                                                fontSize: 14,
                                            }}>
                                            {`${t('pub_scheduled_for')} ${item.scheduledAt !== null ? formatScheduledDateTime(locale, item.scheduledAt, projectTimeZone) : ''}. ${t('pub_future_consequence')}`}
                                        </Text>
                                        <AppButton
                                            label={t('pub_mark_published')}
                                            icon="check"
                                            disabled={busy !== null}
                                            onPress={() => void doPublish()}
                                        />
                                        <AppButton
                                            label={t('common_cancel')}
                                            variant="quiet"
                                            disabled={busy !== null}
                                            onPress={() => setPublishConfirmOpen(false)}
                                        />
                                    </>
                                ) : (
                                    <AppButton
                                        label={t('pub_mark_published')}
                                        icon="check"
                                        disabled={busy !== null}
                                        onPress={() => {
                                            if (flags.needsMarkConfirm) {
                                                setPublishConfirmOpen(true)
                                            } else {
                                                void doPublish()
                                            }
                                        }}
                                    />
                                )}
                            </View>
                        ) : null}

                        {!flags.canMarkPublished &&
                        flags.needsReview &&
                        item.deliveryMode === 'manual' &&
                        item.state === 'scheduled' ? (
                            <Text
                                style={{
                                    color: theme.foreground,
                                    fontFamily: 'HostGrotesk',
                                    fontSize: 14,
                                }}>
                                {t('pub_review_required_note')}
                            </Text>
                        ) : null}

                        {flags.canRetry ? (
                            <AppButton
                                label={t('pub_retry_delivery')}
                                icon="restart"
                                disabled={busy !== null}
                                onPress={() => void doRetry()}
                            />
                        ) : null}

                        {flags.canUndoPublish ? (
                            <AppButton
                                label={t('pub_undo_publish')}
                                variant="secondary"
                                icon="undoLeft"
                                disabled={busy !== null}
                                onPress={() => void doUndo()}
                            />
                        ) : null}

                        {cadence?.kind === 'retry' ? (
                            <CadenceConfirm
                                warnings={cadence.conflict.warnings}
                                busy={busy !== null}
                                onConfirm={() => void doRetry(cadence.conflict.confirmation)}
                                onCancel={() => setCadence(null)}
                            />
                        ) : null}

                        {flags.canReschedule ? (
                            <View style={{ gap: 10 }}>
                                <AppButton
                                    label={t('pub_reschedule')}
                                    variant="secondary"
                                    icon="calendar"
                                    disabled={busy !== null}
                                    onPress={() => {
                                        if (rescheduleOpen) {
                                            setRescheduleOpen(false)
                                        } else {
                                            openReschedule()
                                        }
                                    }}
                                />
                                {rescheduleOpen ? (
                                    <>
                                        {Platform.OS === 'web' ? (
                                            <>
                                                <TextField
                                                    label={t('pub_date_label')}
                                                    value={webDate}
                                                    onChangeText={setWebDate}
                                                    editable={busy === null}
                                                    placeholder="YYYY-MM-DD"
                                                />
                                                <TextField
                                                    label={t('pub_time_label')}
                                                    value={webTime}
                                                    onChangeText={setWebTime}
                                                    editable={busy === null}
                                                    placeholder="HH:mm"
                                                />
                                            </>
                                        ) : (
                                            <>
                                                <PickerRow
                                                    label={t('pub_date_label')}
                                                    value={dateLabel}
                                                    disabled={busy !== null}
                                                    onPress={() =>
                                                        setPickerMode(
                                                            pickerMode === 'date' ? null : 'date'
                                                        )
                                                    }
                                                />
                                                <PickerRow
                                                    label={t('pub_time_label')}
                                                    value={timeLabel}
                                                    disabled={busy !== null}
                                                    onPress={() =>
                                                        setPickerMode(
                                                            pickerMode === 'time' ? null : 'time'
                                                        )
                                                    }
                                                />
                                                {pickerMode !== null ? (
                                                    <DateTimePicker
                                                        value={pickerDate}
                                                        mode={pickerMode}
                                                        locale={localeTag(locale)}
                                                        onChange={onPickerChange}
                                                    />
                                                ) : null}
                                            </>
                                        )}
                                        {scheduleError !== null ? (
                                            <Text
                                                accessibilityLiveRegion="polite"
                                                style={{
                                                    color: theme.destructive,
                                                    fontFamily: 'HostGrotesk',
                                                    fontSize: 13,
                                                }}>
                                                {t(scheduleError)}
                                            </Text>
                                        ) : null}
                                        <AppButton
                                            label={t('pub_apply_schedule')}
                                            disabled={busy !== null}
                                            onPress={() => void doReschedule()}
                                        />
                                    </>
                                ) : null}
                            </View>
                        ) : null}

                        {cadence?.kind === 'reschedule' ? (
                            <CadenceConfirm
                                warnings={cadence.conflict.warnings}
                                busy={busy !== null}
                                onConfirm={() => void doReschedule(cadence.conflict.confirmation)}
                                onCancel={() => setCadence(null)}
                            />
                        ) : null}

                        {flags.canCancel ? (
                            <View style={{ gap: 10 }}>
                                {cancelConfirmOpen ? (
                                    <>
                                        <Text
                                            style={{
                                                color: theme.foreground,
                                                fontFamily: 'HostGrotesk',
                                                fontSize: 14,
                                            }}>
                                            {t('pub_cancel_confirm')}
                                        </Text>
                                        <AppButton
                                            label={t('pub_cancel_publication')}
                                            variant="destructive"
                                            icon="close"
                                            disabled={busy !== null}
                                            onPress={() => void doCancel()}
                                        />
                                        <AppButton
                                            label={t('common_cancel')}
                                            variant="quiet"
                                            disabled={busy !== null}
                                            onPress={() => setCancelConfirmOpen(false)}
                                        />
                                    </>
                                ) : (
                                    <AppButton
                                        label={t('pub_cancel_publication')}
                                        variant="destructive"
                                        icon="close"
                                        disabled={busy !== null}
                                        onPress={() => setCancelConfirmOpen(true)}
                                    />
                                )}
                            </View>
                        ) : null}
                    </ScrollView>
                </SafeAreaView>
            </KeyboardAvoidingView>
        </Modal>
    )
}

/**
 * One media tile. A thumbnail that cannot be shown as an image (a non-image
 * asset, or the web preview, whose image requests carry no auth headers)
 * falls back to a media icon instead of a broken frame.
 */
function MediaThumbnail({
    assetId,
    index,
    serverUrl,
    credentials,
    projectId,
}: {
    readonly assetId: string
    readonly index: number
    readonly serverUrl: string
    readonly credentials: MobileCredentials
    readonly projectId: string
}) {
    const { t, theme } = useApp()
    const [failed, setFailed] = useState(false)
    const label = `${t('media_label')} ${index + 1}`
    if (failed) {
        return (
            <View
                accessibilityLabel={label}
                style={{
                    width: 76,
                    height: 76,
                    borderRadius: radius,
                    backgroundColor: theme.recessed,
                    alignItems: 'center',
                    justifyContent: 'center',
                }}>
                <SolarIcon name="gallery" color={theme.mutedForeground} size={28} />
            </View>
        )
    }
    return (
        <Image
            accessibilityLabel={label}
            source={mediaThumbnailSource(serverUrl, credentials, projectId, assetId)}
            onError={() => setFailed(true)}
            style={{
                width: 76,
                height: 76,
                borderRadius: radius,
                backgroundColor: theme.recessed,
            }}
        />
    )
}

function PickerRow({
    label,
    value,
    onPress,
    disabled = false,
}: {
    readonly label: string
    readonly value: string
    readonly onPress: () => void
    readonly disabled?: boolean
}) {
    const { theme } = useApp()
    return (
        <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${label}: ${value}`}
            accessibilityState={{ disabled }}
            disabled={disabled}
            onPress={onPress}
            style={({ pressed }: { pressed: boolean }) => ({
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 8,
                minHeight: 44,
                paddingHorizontal: 12,
                borderRadius: radius,
                borderWidth: 1,
                borderColor: theme.border,
                backgroundColor: theme.raised,
                opacity: disabled ? 0.45 : pressed ? 0.82 : 1,
            })}>
            <Text
                style={{
                    color: theme.foreground,
                    fontFamily: 'HostGrotesk',
                    fontSize: 14,
                    fontWeight: '500',
                }}>
                {label}
            </Text>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <Text style={{ color: theme.foreground, fontFamily: 'HostGrotesk', fontSize: 15 }}>
                    {value}
                </Text>
                <SolarIcon name="chevronRight" color={theme.mutedForeground} size={18} />
            </View>
        </Pressable>
    )
}
