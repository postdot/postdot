import type { PublicationEditorState } from '@postdot/client'
import DateTimePicker from '@react-native-community/datetimepicker'
import * as Clipboard from 'expo-clipboard'
import { useCallback, useEffect, useMemo, useState } from 'react'
import {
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
    mediaThumbnailSource,
    publishManualPublication,
    reschedulePublication,
    retryPublication,
    undoManualPublication,
    type CadenceConflictError,
} from '../lib/api'
import { getZonedDateTimeParts } from '../lib/date-time'
import {
    formatScheduledDateTime,
    localeTag,
    parseDateTimeInput,
    scheduleErrorKey,
} from '../lib/dates'
import type { MessageKey } from '../lib/i18n'
import {
    channelMediaAssetIds,
    channelVersionText,
    platformLabel,
    publicationActionFlags,
} from '../lib/publication-detail'
import type { QueuePublication } from '../lib/queue'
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

interface CivilParts {
    readonly year: number
    readonly month: number
    readonly day: number
    readonly hour: number
    readonly minute: number
}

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
    readonly onChanged: () => Promise<void>
}) {
    const { t, theme, client, projectId, connection, locale, projectTimeZone, expireSession } =
        useApp()
    const [editor, setEditor] = useState<PublicationEditorState | null>(null)
    const [loadState, setLoadState] = useState<'loading' | 'ready' | 'failed' | 'timeout'>(
        'loading'
    )
    const [busy, setBusy] = useState<ActionKind | null>(null)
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

    const loadEditor = useCallback(async () => {
        if (client === null || projectId === null) return
        setLoadState('loading')
        try {
            setEditor(await getPublicationEditor(client, projectId, item.id))
            setLoadState('ready')
        } catch (caught) {
            if (isAuthenticationError(caught)) {
                void expireSession()
                return
            }
            setLoadState(isTimeoutError(caught) ? 'timeout' : 'failed')
        }
    }, [client, projectId, item.id, expireSession])

    useEffect(() => {
        void loadEditor()
    }, [loadEditor])

    const text = useMemo(() => (editor === null ? null : channelVersionText(editor)), [editor])
    const mediaIds = useMemo(() => (editor === null ? [] : channelMediaAssetIds(editor)), [editor])
    const flags = publicationActionFlags(item, text !== null && text.body.length > 0)

    const failWith = useCallback(
        (caught: unknown): boolean => {
            if (isAuthenticationError(caught)) {
                void expireSession()
                return true
            }
            setActionError(isTimeoutError(caught) ? 'request_timeout' : 'pub_action_failed')
            return false
        },
        [expireSession]
    )

    async function runAction(
        kind: ActionKind,
        action: () => Promise<unknown>,
        successKey: MessageKey,
        afterSuccess?: () => Promise<void> | void
    ): Promise<boolean> {
        if (client === null || projectId === null || busy !== null) return false
        setBusy(kind)
        setActionError(null)
        try {
            await action()
            setNotice(successKey)
            await onChanged()
            if (afterSuccess !== undefined) await afterSuccess()
            return true
        } catch (caught) {
            failWith(caught)
            return false
        } finally {
            setBusy(null)
        }
    }

    async function copyText() {
        if (text === null) return
        try {
            if (!(await Clipboard.setStringAsync(text.body))) throw new Error('clipboard')
            setCopied(true)
        } catch {
            setActionError('pub_copy_failed')
        }
    }

    async function doPublish() {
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
        if (client === null || projectId === null || busy !== null) return
        setBusy('retry')
        setActionError(null)
        try {
            await retryPublication(client, projectId, item.id, cadenceConfirmation)
            setCadence(null)
            setNotice('pub_retry_done')
            await onChanged()
        } catch (caught) {
            if (isCadenceConflict(caught)) {
                setCadence({ kind: 'retry', conflict: caught })
            } else {
                failWith(caught)
            }
        } finally {
            setBusy(null)
        }
    }

    function openReschedule() {
        const next = initialCivil(item.scheduledAt, projectTimeZone)
        setCivil(next)
        setWebDate(`${next.year}-${pad(next.month)}-${pad(next.day)}`)
        setWebTime(`${pad(next.hour)}:${pad(next.minute)}`)
        setScheduleError(null)
        setRescheduleOpen(true)
    }

    function civilFromPickers(): CivilParts {
        if (Platform.OS === 'web') {
            const [year, month, day] = webDate.split('-').map(Number)
            const [hour, minute] = webTime.split(':').map(Number)
            return {
                year: year ?? civil.year,
                month: month ?? civil.month,
                day: day ?? civil.day,
                hour: hour ?? civil.hour,
                minute: minute ?? civil.minute,
            }
        }
        return civil
    }

    async function doReschedule(cadenceConfirmation?: string) {
        if (client === null || projectId === null || busy !== null) return
        if (cadenceConfirmation === undefined) {
            const parts = civilFromPickers()
            const parsed = parseDateTimeInput(
                `${parts.year}-${pad(parts.month)}-${pad(parts.day)} ${pad(parts.hour)}:${pad(parts.minute)}`,
                projectTimeZone
            )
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
        if (client === null || projectId === null || busy !== null) return
        const parts = civilFromPickers()
        const target =
            scheduledAt ??
            (() => {
                const parsed = parseDateTimeInput(
                    `${parts.year}-${pad(parts.month)}-${pad(parts.day)} ${pad(parts.hour)}:${pad(parts.minute)}`,
                    projectTimeZone
                )
                return typeof parsed === 'number' ? parsed : null
            })()
        if (target === null) {
            setScheduleError('schedule_error_invalid')
            return
        }
        setBusy('reschedule')
        setActionError(null)
        setScheduleError(null)
        try {
            await reschedulePublication(client, projectId, item.id, target, cadenceConfirmation)
            setCadence(null)
            setNotice('pub_rescheduled')
            await onChanged()
        } catch (caught) {
            if (isCadenceConflict(caught)) {
                setCadence({ kind: 'reschedule', conflict: caught })
            } else {
                failWith(caught)
            }
        } finally {
            setBusy(null)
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
    const civilDate = new Date(civil.year, civil.month - 1, civil.day, civil.hour, civil.minute)
    const dateLabel = new Intl.DateTimeFormat(localeTag(locale), {
        day: 'numeric',
        month: 'long',
        year: 'numeric',
    }).format(civilDate)
    const timeLabel = new Intl.DateTimeFormat(localeTag(locale), {
        hour: '2-digit',
        minute: '2-digit',
    }).format(civilDate)

    function onPickerChange(event: { readonly type: string }, selected?: Date) {
        if (event.type === 'dismissed' || selected === undefined) {
            setPickerMode(null)
            return
        }
        if (pickerMode === 'date') {
            setCivil(current => ({
                ...current,
                year: selected.getFullYear(),
                month: selected.getMonth() + 1,
                day: selected.getDate(),
            }))
        } else {
            setCivil(current => ({
                ...current,
                hour: selected.getHours(),
                minute: selected.getMinutes(),
            }))
        }
        setPickerMode(null)
    }

    return (
        <Modal transparent animationType="slide" onRequestClose={onClose}>
            <KeyboardAvoidingView
                style={{ flex: 1, justifyContent: 'flex-end' }}
                behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
                <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={t('common_close')}
                    onPress={onClose}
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
                                        fontSize: 17,
                                        fontWeight: '600',
                                    }}>
                                    {channelName}
                                </Text>
                                <Text style={{ color: theme.mutedForeground, fontSize: 13 }}>
                                    {subtitle}
                                </Text>
                            </View>
                            <Pressable
                                accessibilityRole="button"
                                accessibilityLabel={t('common_close')}
                                onPress={onClose}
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
                            {item.scheduledAt !== null ? (
                                <MutedText>
                                    {`${t('pub_scheduled_for')} ${formatScheduledDateTime(locale, item.scheduledAt, projectTimeZone)}`}
                                </MutedText>
                            ) : item.publishedAt !== null ? (
                                <MutedText>
                                    {`${t('pub_published_on')} ${formatScheduledDateTime(locale, item.publishedAt, projectTimeZone)}`}
                                </MutedText>
                            ) : null}
                        </View>

                        {item.errorMessage !== null && item.errorMessage.length > 0 ? (
                            <Text style={{ color: theme.destructive, fontSize: 13 }}>
                                {item.errorMessage}
                            </Text>
                        ) : null}

                        {item.externalUrl !== null && item.externalUrl.length > 0 ? (
                            <Pressable
                                accessibilityRole="link"
                                accessibilityLabel={item.externalUrl}
                                onPress={() => void Linking.openURL(item.externalUrl ?? '')}
                                style={{ minHeight: 44, justifyContent: 'center' }}>
                                <Text style={{ color: theme.link, fontSize: 14 }}>
                                    {item.externalUrl}
                                </Text>
                            </Pressable>
                        ) : null}

                        {actionError !== null ? <ErrorBanner message={t(actionError)} /> : null}
                        {notice !== null ? (
                            <Text
                                accessibilityLiveRegion="polite"
                                style={{ color: theme.published, fontSize: 14 }}>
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
                                                fontSize: 15,
                                                fontWeight: '600',
                                            }}>
                                            {t('pub_channel_text')}
                                        </Text>
                                        {text.headline.length > 0 ? (
                                            <Text
                                                style={{
                                                    color: theme.foreground,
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
                                                style={{ color: theme.published, fontSize: 14 }}>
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
                                                <Image
                                                    key={assetId}
                                                    accessibilityLabel={`${t('media_label')} ${index + 1}`}
                                                    source={mediaThumbnailSource(
                                                        connection.serverUrl,
                                                        connection.credentials,
                                                        projectId,
                                                        assetId
                                                    )}
                                                    style={{
                                                        width: 76,
                                                        height: 76,
                                                        borderRadius: radius,
                                                        backgroundColor: theme.recessed,
                                                    }}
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
                                    onChangeText={setPublishedUrl}
                                    keyboardType="url"
                                    placeholder="https://…"
                                    autoCapitalize="none"
                                />
                                {publishConfirmOpen && flags.needsMarkConfirm ? (
                                    <>
                                        <Text style={{ color: theme.foreground, fontSize: 14 }}>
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
                                                    placeholder="YYYY-MM-DD"
                                                />
                                                <TextField
                                                    label={t('pub_time_label')}
                                                    value={webTime}
                                                    onChangeText={setWebTime}
                                                    placeholder="HH:mm"
                                                />
                                            </>
                                        ) : (
                                            <>
                                                <PickerRow
                                                    label={t('pub_date_label')}
                                                    value={dateLabel}
                                                    onPress={() =>
                                                        setPickerMode(
                                                            pickerMode === 'date' ? null : 'date'
                                                        )
                                                    }
                                                />
                                                <PickerRow
                                                    label={t('pub_time_label')}
                                                    value={timeLabel}
                                                    onPress={() =>
                                                        setPickerMode(
                                                            pickerMode === 'time' ? null : 'time'
                                                        )
                                                    }
                                                />
                                                {pickerMode !== null ? (
                                                    <DateTimePicker
                                                        value={civilDate}
                                                        mode={pickerMode}
                                                        onChange={onPickerChange}
                                                    />
                                                ) : null}
                                            </>
                                        )}
                                        {scheduleError !== null ? (
                                            <Text
                                                accessibilityLiveRegion="polite"
                                                style={{ color: theme.destructive, fontSize: 13 }}>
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
                                        <Text style={{ color: theme.foreground, fontSize: 14 }}>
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

function PickerRow({
    label,
    value,
    onPress,
}: {
    readonly label: string
    readonly value: string
    readonly onPress: () => void
}) {
    const { theme } = useApp()
    return (
        <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${label}: ${value}`}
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
                opacity: pressed ? 0.82 : 1,
            })}>
            <Text style={{ color: theme.foreground, fontSize: 14, fontWeight: '500' }}>
                {label}
            </Text>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <Text style={{ color: theme.foreground, fontSize: 15 }}>{value}</Text>
                <SolarIcon name="chevronRight" color={theme.mutedForeground} size={18} />
            </View>
        </Pressable>
    )
}
