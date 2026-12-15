import type { PublicationEditorState } from '@postdot/client'
import * as Clipboard from 'expo-clipboard'
import * as Haptics from 'expo-haptics'
import { Image } from 'expo-image'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AccessibilityInfo, Linking, Pressable, ScrollView, Text, View } from 'react-native'

import { ChannelAvatar } from '../components/brand/ChannelAvatar'
import { SolarIcon } from '../components/Icon'
import { ActionButton } from '../components/primitives/ActionButton'
import { BottomSheet } from '../components/primitives/BottomSheet'
import { GroupedSection } from '../components/primitives/GroupedSection'
import { SettingsRow } from '../components/primitives/SettingsRow'
import { TextField } from '../components/primitives/TextField'
import {
    CadenceConfirm,
    ConfirmSubject,
    DateTimePickerFields,
    ErrorBanner,
    LoadingRow,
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
    formatScheduledDateTime,
    scheduleErrorKey,
    timestampFromCivil,
    type CivilDateTime,
} from '../lib/dates'
import type { MessageKey } from '../lib/i18n'
import {
    channelMediaAssetIds,
    channelTextBlocks,
    channelVersionText,
    platformLabel,
    publicationActionFlags,
    type ChannelTextBlock,
} from '../lib/publication-detail'
import { invalidateProjectQueries, isQueryCanceled } from '../lib/query-cache'
import { deliveredAt, type QueuePublication } from '../lib/queue'
import { useApp } from '../lib/state'
import { fontFor } from '../lib/theme'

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

/** One success haptic at the commit moment of a sheet action. */
function notifySuccess(): void {
    if (process.env.EXPO_OS === 'web') return
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined)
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
    const { t, theme, client, projectId, connection, locale, rtl, projectTimeZone, expireSession } =
        useApp()
    const [editor, setEditor] = useState<PublicationEditorState | null>(null)
    const [loadState, setLoadState] = useState<'loading' | 'ready' | 'failed' | 'timeout'>(
        'loading'
    )
    const [busy, setBusy] = useState<ActionKind | null>(null)
    const busyRef = useRef(false)
    const [listRefreshFailed, setListRefreshFailed] = useState(false)
    const [actionError, setActionError] = useState<MessageKey | null>(null)
    const [notice, setNotice] = useState<MessageKey | null>(null)
    const [copied, setCopied] = useState<'headline' | 'body' | null>(null)
    const [publishedNow, setPublishedNow] = useState(false)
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
    const [scheduleError, setScheduleError] = useState<MessageKey | null>(null)

    // One read at a time: closing the sheet, opening another publication or a
    // reload after an action cancels the previous request instead of leaving
    // it to land on a sheet that moved on.
    const editorRequest = useRef<AbortController | null>(null)
    const loadEditor = useCallback(
        async (showLoading = true) => {
            if (client === null || projectId === null) return
            editorRequest.current?.abort()
            const controller = new AbortController()
            editorRequest.current = controller
            if (showLoading) setLoadState('loading')
            try {
                const loaded = await getPublicationEditor(
                    client,
                    projectId,
                    item.id,
                    controller.signal
                )
                if (controller.signal.aborted) return
                setEditor(loaded)
                setCopied(null)
                setLoadState('ready')
            } catch (caught) {
                if (controller.signal.aborted || isQueryCanceled(caught)) return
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
        return () => {
            editorRequest.current?.abort()
        }
    }, [loadEditor])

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
    const refreshAfterAction = useCallback(
        async (reloadEditor = true): Promise<void> => {
            // This action changed the project's publications, so every cached list
            // that reads them is stale: the queue, the calendar and the badge.
            if (projectId !== null) invalidateProjectQueries(projectId)
            if (reloadEditor) await loadEditor(false)
            let refreshed = false
            try {
                refreshed = await onChanged()
            } catch {
                refreshed = false
            }
            setListRefreshFailed(!refreshed)
            if (!refreshed) announce('pub_list_refresh_failed')
        },
        [loadEditor, onChanged, announce, projectId]
    )

    const text = useMemo(() => (editor === null ? null : channelVersionText(editor)), [editor])
    const textBlocks = useMemo(() => (text === null ? [] : channelTextBlocks(text)), [text])
    const mediaIds = useMemo(() => (editor === null ? [] : channelMediaAssetIds(editor)), [editor])
    const flags = publicationActionFlags(item, textBlocks.length > 0)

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
        setCopied(null)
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
        options: {
            readonly afterSuccess?: () => Promise<void> | void
            /**
             * A cancel closes the sheet, so reloading the editor snapshot it is
             * about to unmount throws the read away. False keeps the cache
             * invalidation and the list refresh without that wasted round trip.
             */
            readonly reloadEditor?: boolean
        } = {}
    ): Promise<boolean> {
        if (!beginAction(kind)) return false
        try {
            await action()
            notifySuccess()
            setNotice(successKey)
            announce(successKey)
            await refreshAfterAction(options.reloadEditor ?? true)
            if (options.afterSuccess !== undefined) await options.afterSuccess()
            return true
        } catch (caught) {
            failWith(caught)
            return false
        } finally {
            endAction()
        }
    }

    /**
     * One text block at a time, as Studio copies a hand-published channel:
     * the clipboard never carries a headline inside the body.
     */
    async function copyBlock(block: ChannelTextBlock) {
        if (busyRef.current) return
        setNotice(null)
        setActionError(null)
        try {
            if (!(await Clipboard.setStringAsync(block.text))) throw new Error('clipboard')
            notifySuccess()
            setCopied(block.kind)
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
            setPublishedNow(true)
        }
    }

    async function doUndo() {
        const undone = await runAction(
            'undo',
            () => undoManualPublication(client!, projectId!, item.id),
            'pub_publish_undone'
        )
        if (undone) setPublishedNow(false)
    }

    async function doRetry(cadenceConfirmation?: string) {
        if (!beginAction('retry')) return
        try {
            await retryPublication(client!, projectId!, item.id, cadenceConfirmation)
            notifySuccess()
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
        setCivil(initialCivil(item.scheduledAt, projectTimeZone))
        setScheduleError(null)
        setNotice(null)
        setCopied(null)
        setListRefreshFailed(false)
        setRescheduleOpen(true)
    }

    async function doReschedule(cadenceConfirmation?: string) {
        if (client === null || projectId === null || busyRef.current) return
        if (cadenceConfirmation === undefined) {
            const parsed = timestampFromCivil(civil, projectTimeZone)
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
        const parsed = timestampFromCivil(civil, projectTimeZone)
        const target = scheduledAt ?? (typeof parsed === 'number' ? parsed : null)
        if (target === null) {
            setScheduleError('schedule_error_invalid')
            return
        }
        if (!beginAction('reschedule')) return
        setScheduleError(null)
        try {
            await reschedulePublication(client!, projectId!, item.id, target, cadenceConfirmation)
            notifySuccess()
            setCadence(null)
            setNotice('pub_rescheduled')
            announce('pub_rescheduled')
            setRescheduleOpen(false)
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
            { afterSuccess: onClose, reloadEditor: false }
        )
    }

    const stateKey = stateKeys[item.state] ?? 'state_draft'
    const channelName = editor?.channel.name ?? item.channelName
    const platform = editor === null ? null : platformLabel(editor.channel.profileId)
    const subtitle =
        platform ??
        t(item.deliveryMode === 'manual' ? 'pub_delivery_manual' : 'pub_delivery_automatic')
    const postTitle = editor?.post.title ?? item.postTitle
    const shownAt = deliveredAt(item)
    const externalUrl =
        item.externalUrl !== null && item.externalUrl.length > 0
            ? normalizePublishedUrl(item.externalUrl)
            : null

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

    const needsReviewRow =
        flags.needsReview && item.state !== 'published' && item.state !== 'cancelled'
    const statusValue = needsReviewRow ? `${t(stateKey)} · ${t('review_required')}` : t(stateKey)
    const hasActionRows = flags.canCopyText || flags.canReschedule || flags.canUndoPublish
    // Undo sits with the outcome it reverses: marking published is one tap, so
    // taking it back is one tap too, even before the list behind the sheet
    // has caught up (a failed list refresh must not strand the change).
    const undoOffered = notice === 'pub_marked_published' && (publishedNow || flags.canUndoPublish)

    return (
        <BottomSheet visible onClose={handleClose} canDismiss={() => !busyRef.current}>
            <>
                <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 12 }}>
                    <ChannelAvatar
                        name={channelName}
                        profileId={editor?.channel.profileId ?? item.channelProfileId}
                        size={40}
                        showBadge
                        backgroundColor={theme.recessed}
                        foregroundColor={theme.foreground}
                    />
                    <View style={{ flex: 1, minWidth: 0 }}>
                        <Text
                            accessibilityRole="header"
                            numberOfLines={2}
                            style={{
                                color: theme.foreground,
                                fontFamily: fontFor(600),
                                fontSize: 17,
                            }}>
                            {channelName}
                        </Text>
                        <Text
                            style={{
                                color: theme.mutedForeground,
                                fontFamily: fontFor(),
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
                            fontFamily: fontFor(600),
                            fontSize: 16,
                        }}>
                        {postTitle}
                    </Text>
                ) : null}

                <GroupedSection title={t('pub_details')}>
                    <SettingsRow label={t('pub_status')} value={statusValue} />
                    {shownAt !== null ? (
                        <SettingsRow
                            label={t(
                                item.state === 'published'
                                    ? 'pub_published_on'
                                    : 'pub_scheduled_for'
                            )}
                            value={formatScheduledDateTime(locale, shownAt, projectTimeZone)}
                        />
                    ) : null}
                    <SettingsRow
                        label={t('pub_delivery_label')}
                        value={t(
                            item.deliveryMode === 'manual'
                                ? 'pub_delivery_manual'
                                : 'pub_delivery_automatic'
                        )}
                    />
                    {platform !== null ? (
                        <SettingsRow label={t('pub_platform_label')} value={platform} />
                    ) : null}
                </GroupedSection>

                {item.errorMessage !== null && item.errorMessage.length > 0 ? (
                    <Text
                        style={{
                            color: theme.destructive,
                            fontFamily: fontFor(),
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
                                fontFamily: fontFor(),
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
                            fontFamily: fontFor(),
                            fontSize: 14,
                        }}>
                        {item.externalUrl}
                    </Text>
                ) : null}

                {actionError !== null ? <ErrorBanner message={t(actionError)} /> : null}
                {listRefreshFailed ? <ErrorBanner message={t('pub_list_refresh_failed')} /> : null}
                {notice !== null ? (
                    <View style={{ gap: 8 }}>
                        <Text
                            accessibilityLiveRegion="polite"
                            style={{
                                color: theme.published,
                                fontFamily: fontFor(),
                                fontSize: 14,
                            }}>
                            {t(notice)}
                        </Text>
                        {undoOffered ? (
                            <ActionButton
                                label={t('common_undo')}
                                variant="secondary"
                                loading={busy === 'undo'}
                                disabled={busy !== null}
                                onPress={() => void doUndo()}
                            />
                        ) : null}
                    </View>
                ) : null}

                {loadState === 'loading' ? <LoadingRow label={t('common_loading')} /> : null}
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
                                        fontFamily: fontFor(600),
                                        fontSize: 15,
                                    }}>
                                    {t('pub_channel_text')}
                                </Text>
                                {text.headline.length > 0 ? (
                                    <Text
                                        style={{
                                            color: theme.foreground,
                                            fontFamily: fontFor(600),
                                            fontSize: 15,
                                        }}>
                                        {text.headline}
                                    </Text>
                                ) : null}
                                {text.body.length > 0 ? (
                                    <Text
                                        selectable
                                        style={{
                                            color: theme.foreground,
                                            fontFamily: fontFor(),
                                            fontSize: 15,
                                            lineHeight: 21,
                                        }}>
                                        {text.body}
                                    </Text>
                                ) : null}
                            </View>
                        ) : null}

                        {mediaIds.length > 0 && connection !== null && projectId !== null ? (
                            <View style={{ gap: 8 }}>
                                <Text
                                    accessibilityRole="header"
                                    style={{
                                        color: theme.foreground,
                                        fontFamily: fontFor(600),
                                        fontSize: 15,
                                    }}>
                                    {t('media_label')}
                                </Text>
                                <ScrollView
                                    horizontal
                                    showsHorizontalScrollIndicator={false}
                                    contentContainerStyle={{ gap: 8, paddingEnd: 4 }}>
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
                                </ScrollView>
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
                            ltr
                        />
                        {publishConfirmOpen && flags.needsMarkConfirm ? (
                            <>
                                <ConfirmSubject
                                    title={channelName}
                                    detail={
                                        item.scheduledAt !== null
                                            ? `${t('pub_scheduled_for')} ${formatScheduledDateTime(locale, item.scheduledAt, projectTimeZone)}`
                                            : undefined
                                    }
                                />
                                <Text
                                    style={{
                                        color: theme.foreground,
                                        fontFamily: fontFor(),
                                        fontSize: 14,
                                    }}>
                                    {t('pub_future_consequence')}
                                </Text>
                                <ActionButton
                                    label={t('pub_mark_published')}
                                    icon="check"
                                    loading={busy === 'publish'}
                                    disabled={busy !== null}
                                    onPress={() => void doPublish()}
                                />
                                <ActionButton
                                    label={t('common_cancel')}
                                    variant="ghost"
                                    disabled={busy !== null}
                                    onPress={() => setPublishConfirmOpen(false)}
                                />
                            </>
                        ) : (
                            <ActionButton
                                label={t('pub_mark_published')}
                                icon="check"
                                loading={busy === 'publish'}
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
                            fontFamily: fontFor(),
                            fontSize: 14,
                        }}>
                        {t('pub_review_required_note')}
                    </Text>
                ) : null}

                {flags.canRetry ? (
                    <ActionButton
                        label={t('pub_retry_delivery')}
                        icon="restart"
                        loading={busy === 'retry'}
                        disabled={busy !== null}
                        onPress={() => void doRetry()}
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

                {hasActionRows ? (
                    <GroupedSection title={t('pub_actions')}>
                        {flags.canCopyText
                            ? textBlocks.map(block => (
                                  <SettingsRow
                                      key={block.kind}
                                      label={t(
                                          block.kind === 'headline'
                                              ? 'pub_copy_title'
                                              : 'pub_copy_text'
                                      )}
                                      value={copied === block.kind ? t('pub_copied') : undefined}
                                      icon={
                                          <SolarIcon
                                              name="copy"
                                              color={theme.mutedForeground}
                                              size={20}
                                          />
                                      }
                                      onPress={
                                          busy === null ? () => void copyBlock(block) : undefined
                                      }
                                  />
                              ))
                            : null}
                        {flags.canReschedule ? (
                            <SettingsRow
                                label={t('pub_reschedule')}
                                value={
                                    item.scheduledAt !== null
                                        ? formatScheduledDateTime(
                                              locale,
                                              item.scheduledAt,
                                              projectTimeZone
                                          )
                                        : undefined
                                }
                                icon={
                                    <SolarIcon
                                        name="calendar"
                                        color={theme.mutedForeground}
                                        size={20}
                                    />
                                }
                                onPress={
                                    busy === null
                                        ? () => {
                                              if (rescheduleOpen) {
                                                  setRescheduleOpen(false)
                                              } else {
                                                  openReschedule()
                                              }
                                          }
                                        : undefined
                                }
                            />
                        ) : null}
                        {/* One way back, not two: while the notice under the
                            status carries the inline Undo, this row steps aside. */}
                        {flags.canUndoPublish && !undoOffered ? (
                            <SettingsRow
                                label={t('pub_undo_publish')}
                                icon={
                                    <SolarIcon
                                        name="undoLeft"
                                        color={theme.mutedForeground}
                                        size={20}
                                        mirrored={rtl}
                                    />
                                }
                                onPress={busy === null ? () => void doUndo() : undefined}
                            />
                        ) : null}
                    </GroupedSection>
                ) : null}

                {flags.canReschedule && rescheduleOpen ? (
                    <View style={{ gap: 10 }}>
                        <DateTimePickerFields
                            civil={civil}
                            onChange={setCivil}
                            disabled={busy !== null}
                        />
                        {scheduleError !== null ? (
                            <Text
                                accessibilityLiveRegion="polite"
                                style={{
                                    color: theme.destructive,
                                    fontFamily: fontFor(),
                                    fontSize: 13,
                                }}>
                                {t(scheduleError)}
                            </Text>
                        ) : null}
                        <ActionButton
                            label={t('pub_apply_schedule')}
                            loading={busy === 'reschedule'}
                            disabled={busy !== null}
                            onPress={() => void doReschedule()}
                        />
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
                                <ConfirmSubject
                                    title={channelName}
                                    detail={
                                        item.scheduledAt !== null
                                            ? formatScheduledDateTime(
                                                  locale,
                                                  item.scheduledAt,
                                                  projectTimeZone
                                              )
                                            : undefined
                                    }
                                />
                                <Text
                                    style={{
                                        color: theme.foreground,
                                        fontFamily: fontFor(),
                                        fontSize: 14,
                                    }}>
                                    {t('pub_cancel_confirm')}
                                </Text>
                                <ActionButton
                                    label={t('pub_cancel_publication')}
                                    variant="destructive"
                                    icon="close"
                                    loading={busy === 'cancel'}
                                    disabled={busy !== null}
                                    onPress={() => void doCancel()}
                                />
                                <ActionButton
                                    label={t('common_cancel')}
                                    variant="ghost"
                                    disabled={busy !== null}
                                    onPress={() => setCancelConfirmOpen(false)}
                                />
                            </>
                        ) : (
                            <ActionButton
                                label={t('pub_cancel_publication')}
                                variant="destructive"
                                icon="close"
                                disabled={busy !== null}
                                onPress={() => setCancelConfirmOpen(true)}
                            />
                        )}
                    </View>
                ) : null}
            </>
        </BottomSheet>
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
                accessible
                accessibilityLabel={label}
                style={{
                    width: 96,
                    height: 96,
                    borderRadius: 12,
                    borderCurve: 'continuous',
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
            contentFit="cover"
            cachePolicy="memory-disk"
            onError={() => setFailed(true)}
            style={{
                width: 96,
                height: 96,
                borderRadius: 12,
                backgroundColor: theme.recessed,
            }}
        />
    )
}
