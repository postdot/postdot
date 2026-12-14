import type { PublicationApprovalRequest } from '@postdot/client'
import { useFocusEffect } from 'expo-router'
import { useCallback, useEffect, useMemo, useState } from 'react'
import {
    KeyboardAvoidingView,
    Modal,
    Platform,
    Pressable,
    RefreshControl,
    ScrollView,
    Text,
    View,
} from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'

import {
    AppButton,
    CadenceConfirm,
    Card,
    DateTimePickerFields,
    EmptyState,
    ErrorBanner,
    LoadingRow,
    MutedText,
    Screen,
    TextField,
    TitleRow,
} from '../components/ui'
import {
    approveRequest,
    isAuthenticationError,
    isCadenceConflict,
    isInsufficientApiKeyError,
    isTimeoutError,
    listApprovalRequests,
    listPublicationsPage,
    MobileApiError,
    rejectRequest,
    type CadenceConflictError,
    type PublicationsPage,
} from '../lib/api'
import {
    civilFromTimestamp,
    formatScheduledDateTime,
    scheduleErrorKey,
    timestampFromCivil,
    type CivilDateTime,
} from '../lib/dates'
import { invalidateProjectQueries, queryKeys } from '../lib/query-cache'
import type { QueuePublication } from '../lib/queue'
import { publicationTitle } from '../lib/queue'
import { useApp } from '../lib/state'
import { fontFor, radius } from '../lib/theme'
import { useCachedQuery } from '../lib/use-query'

export function ApprovalsScreen() {
    const { t, client, projectId, theme, expireSession } = useApp()

    const loadRequests = useCallback(
        async (signal: AbortSignal): Promise<readonly PublicationApprovalRequest[]> => {
            if (client === null || projectId === null) return []
            return listApprovalRequests(client, projectId, signal)
        },
        [client, projectId]
    )
    // The same keys the queue and the badge read: one answer per project,
    // shared by every screen that needs it.
    const loadPublications = useCallback(
        async (signal: AbortSignal): Promise<PublicationsPage> => {
            if (client === null || projectId === null) return { publications: [], nextCursor: null }
            return listPublicationsPage(client, projectId, { signal })
        },
        [client, projectId]
    )
    const approvals = useCachedQuery(
        projectId === null ? null : queryKeys.approvalRequests(projectId),
        loadRequests
    )
    const publicationList = useCachedQuery(
        projectId === null ? null : queryKeys.publications(projectId),
        loadPublications
    )
    const publications = useMemo(
        () =>
            new Map(
                (publicationList.data?.publications ?? []).map(item => [item.id, item] as const)
            ),
        [publicationList.data]
    )
    const failure = approvals.error !== null ? approvals.error : publicationList.error
    const error = failure === null ? null : isTimeoutError(failure) ? 'timeout' : 'error'
    const requests = approvals.data ?? null
    const refreshing = approvals.isRefreshing || publicationList.isRefreshing
    const refreshApprovals = approvals.refresh
    const refreshPublications = publicationList.refresh

    const refresh = useCallback(() => {
        void refreshApprovals()
        void refreshPublications()
    }, [refreshApprovals, refreshPublications])

    // Opening the Approvals tab revalidates against the freshness window,
    // so the list and the tab badge stay current without a manual pull.
    // A fresh cache entry still paints without a request.
    const revalidateApprovals = approvals.revalidate
    const revalidatePublications = publicationList.revalidate
    useFocusEffect(
        useCallback(() => {
            void revalidateApprovals()
            void revalidatePublications()
        }, [revalidateApprovals, revalidatePublications])
    )

    useEffect(() => {
        if (
            isAuthenticationError(approvals.error) ||
            isAuthenticationError(publicationList.error)
        ) {
            void expireSession()
        }
    }, [approvals.error, publicationList.error, expireSession])

    // A decision changes the queue, the calendar and the badge as well, so the
    // whole project scope goes stale and every reader asks again.
    const onDecided = useCallback(() => {
        if (projectId !== null) invalidateProjectQueries(projectId)
    }, [projectId])

    return (
        <Screen>
            <KeyboardAvoidingView
                style={{ flex: 1 }}
                behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
                <ScrollView
                    contentContainerStyle={{ padding: 16, paddingBottom: 32, gap: 16 }}
                    keyboardShouldPersistTaps="handled"
                    refreshControl={
                        <RefreshControl
                            refreshing={refreshing}
                            onRefresh={refresh}
                            tintColor={theme.action}
                        />
                    }>
                    <TitleRow title={t('approvals_title')} />
                    {approvals.isLoading && !error ? (
                        <LoadingRow label={t('common_loading')} />
                    ) : null}
                    {error ? (
                        <ErrorBanner
                            message={
                                error === 'timeout'
                                    ? t('request_timeout')
                                    : t('approvals_load_failed')
                            }
                            onRetry={refresh}
                        />
                    ) : null}
                    {requests !== null && requests.length === 0 ? (
                        <EmptyState
                            icon="inbox"
                            title={t('approvals_empty_title')}
                            description={t('approvals_empty_description')}
                        />
                    ) : null}
                    {(requests ?? []).map(request => (
                        <ApprovalCard
                            key={request.id}
                            request={request}
                            publication={publications.get(request.publicationId)}
                            onDecided={onDecided}
                        />
                    ))}
                </ScrollView>
            </KeyboardAvoidingView>
        </Screen>
    )
}

function ApprovalCard({
    request,
    publication,
    onDecided,
}: {
    readonly request: PublicationApprovalRequest
    readonly publication: QueuePublication | undefined
    readonly onDecided: () => void
}) {
    const { t, client, projectId, theme, locale, projectTimeZone, expireSession } = useApp()
    const [note, setNote] = useState('')
    const [busy, setBusy] = useState(false)
    const [menuOpen, setMenuOpen] = useState(false)
    const [rejectOpen, setRejectOpen] = useState(false)
    const [message, setMessage] = useState<string | null>(null)
    const [failed, setFailed] = useState(false)
    const [capabilityBlocked, setCapabilityBlocked] = useState(false)
    const [cadence, setCadence] = useState<{
        readonly conflict: CadenceConflictError
        readonly input: {
            readonly scheduledAt?: number
            readonly publishNow?: boolean
        }
    } | null>(null)
    const [civil, setCivil] = useState<CivilDateTime | null>(null)
    const [scheduleError, setScheduleError] = useState<string | null>(null)

    const title = useMemo(
        () => (publication !== undefined ? publicationTitle(publication) : ''),
        [publication]
    )

    async function performApprove(input: {
        readonly scheduledAt?: number
        readonly publishNow?: boolean
        readonly cadenceConfirmation?: string
    }): Promise<boolean> {
        if (client === null || projectId === null) return false
        setBusy(true)
        setFailed(false)
        setCapabilityBlocked(false)
        setMessage(null)
        try {
            await approveRequest(client, projectId, request.publicationId, input)
            setMessage(t('approval_done_approved'))
            setCadence(null)
            setCivil(null)
            setScheduleError(null)
            setMenuOpen(false)
            onDecided()
            return true
        } catch (caught) {
            if (isAuthenticationError(caught)) {
                void expireSession()
                return false
            }
            if (isCadenceConflict(caught)) {
                setCadence({ conflict: caught, input })
                return false
            }
            if (caught instanceof MobileApiError && caught.code === 'invalid_time') {
                const nextHour = Math.ceil((Date.now() + 3_600_000) / 60_000) * 60_000
                setCivil(civilFromTimestamp(nextHour, projectTimeZone))
                setScheduleError(t('approval_time_invalid'))
                setMenuOpen(false)
                return false
            }
            if (isInsufficientApiKeyError(caught)) {
                setCapabilityBlocked(true)
                return false
            }
            setFailed(true)
            return false
        } finally {
            setBusy(false)
        }
    }

    async function decide(action: 'approve' | 'publishNow') {
        if (action === 'approve') {
            await performApprove({ scheduledAt: request.proposedScheduledAt })
            return
        }
        await performApprove({ publishNow: true })
    }

    async function submitReject() {
        if (client === null || projectId === null) return
        setBusy(true)
        setFailed(false)
        setCapabilityBlocked(false)
        setMessage(null)
        try {
            await rejectRequest(client, projectId, request.publicationId, note)
            setMessage(t('approval_done_rejected'))
            setCivil(null)
            setScheduleError(null)
            setRejectOpen(false)
            setMenuOpen(false)
            onDecided()
        } catch (caught) {
            if (isAuthenticationError(caught)) {
                void expireSession()
                return
            }
            if (isInsufficientApiKeyError(caught)) {
                setCapabilityBlocked(true)
                return
            }
            setFailed(true)
        } finally {
            setBusy(false)
        }
    }

    function closeReject() {
        if (busy) return
        setRejectOpen(false)
        setFailed(false)
    }

    async function scheduleWithNewTime() {
        if (civil === null) return
        const parsed = timestampFromCivil(civil, projectTimeZone)
        if (typeof parsed !== 'number') {
            setScheduleError(t(scheduleErrorKey(parsed)))
            return
        }
        if (parsed <= Date.now()) {
            setScheduleError(t('schedule_error_past'))
            return
        }
        setScheduleError(null)
        await performApprove({ scheduledAt: parsed })
    }

    async function confirmCadence() {
        if (cadence === null) return
        await performApprove({
            ...cadence.input,
            cadenceConfirmation: cadence.conflict.confirmation,
        })
    }

    return (
        <>
            <Card>
                <Text
                    style={{
                        color: theme.foreground,
                        fontFamily: fontFor(600),
                        fontSize: 16,
                    }}
                    numberOfLines={2}>
                    {title.length > 0 ? title : t('approval_requests_title')}
                </Text>
                {publication !== undefined ? (
                    <MutedText numberOfLines={2}>
                        {publication.sourceExcerpt ?? publication.channelName}
                    </MutedText>
                ) : null}
                <MutedText>
                    {`${t('approval_proposed_for')} ${formatScheduledDateTime(locale, request.proposedScheduledAt, projectTimeZone)}`}
                    {publication !== undefined ? ` · ${publication.channelName}` : ''}
                </MutedText>
                {message !== null ? (
                    <Text
                        accessibilityLiveRegion="polite"
                        style={{
                            color: theme.foreground,
                            fontFamily: fontFor(),
                            fontSize: 14,
                        }}>
                        {message}
                    </Text>
                ) : null}
                {failed && !rejectOpen ? (
                    <ErrorBanner message={t('approval_action_failed')} />
                ) : null}
                {capabilityBlocked && !rejectOpen ? (
                    <ErrorBanner message={t('approval_missing_capability')} />
                ) : null}
                {cadence !== null ? (
                    <CadenceConfirm
                        warnings={cadence.conflict.warnings}
                        busy={busy}
                        onConfirm={() => void confirmCadence()}
                        onCancel={() => setCadence(null)}
                    />
                ) : null}
                {civil !== null ? (
                    <View style={{ gap: 8 }}>
                        {scheduleError !== null ? <ErrorBanner message={scheduleError} /> : null}
                        <DateTimePickerFields civil={civil} onChange={setCivil} disabled={busy} />
                        <AppButton
                            label={t('approval_schedule_new_time')}
                            disabled={busy}
                            onPress={() => void scheduleWithNewTime()}
                        />
                        <AppButton
                            label={t('approval_requests_reject')}
                            variant="quiet"
                            disabled={busy}
                            onPress={() => {
                                setFailed(false)
                                setCapabilityBlocked(false)
                                setRejectOpen(true)
                            }}
                        />
                        <AppButton
                            label={t('common_cancel')}
                            variant="quiet"
                            disabled={busy}
                            onPress={() => {
                                setCivil(null)
                                setScheduleError(null)
                            }}
                        />
                    </View>
                ) : (
                    <>
                        <AppButton
                            label={t('approval_requests_approve')}
                            icon="check"
                            disabled={busy}
                            onPress={() => void decide('approve')}
                        />
                        <AppButton
                            label={t('approval_more_actions')}
                            variant="quiet"
                            disabled={busy}
                            accessibilityLabel={t('approval_more_actions')}
                            expanded={menuOpen}
                            onPress={() => setMenuOpen(open => !open)}
                        />
                        {menuOpen ? (
                            <View style={{ gap: 8 }}>
                                <AppButton
                                    label={t('approval_requests_publish_now')}
                                    variant="secondary"
                                    disabled={busy}
                                    onPress={() => void decide('publishNow')}
                                />
                                <AppButton
                                    label={t('approval_requests_reject')}
                                    variant="quiet"
                                    disabled={busy}
                                    onPress={() => {
                                        setMenuOpen(false)
                                        setFailed(false)
                                        setRejectOpen(true)
                                    }}
                                />
                            </View>
                        ) : null}
                    </>
                )}
            </Card>
            <Modal
                transparent
                animationType="slide"
                visible={rejectOpen}
                onRequestClose={closeReject}>
                <KeyboardAvoidingView
                    style={{ flex: 1, justifyContent: 'flex-end' }}
                    behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
                    <Pressable
                        accessible={false}
                        accessibilityRole="button"
                        accessibilityLabel={t('common_close')}
                        onPress={closeReject}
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
                            padding: 16,
                            gap: 12,
                        }}>
                        <Text
                            accessibilityRole="header"
                            style={{
                                color: theme.foreground,
                                fontFamily: fontFor(600),
                                fontSize: 16,
                            }}>
                            {t('approval_reject_confirm')}
                        </Text>
                        <TextField
                            label={t('approval_note_label')}
                            value={note}
                            onChangeText={setNote}
                            hint={t('approval_note_hint')}
                            editable={!busy}
                        />
                        {failed ? <ErrorBanner message={t('approval_action_failed')} /> : null}
                        {capabilityBlocked ? (
                            <ErrorBanner message={t('approval_missing_capability')} />
                        ) : null}
                        <AppButton
                            label={t('approval_requests_reject')}
                            variant="destructive"
                            disabled={busy}
                            onPress={() => void submitReject()}
                        />
                        <AppButton
                            label={t('common_cancel')}
                            variant="quiet"
                            disabled={busy}
                            onPress={closeReject}
                        />
                    </SafeAreaView>
                </KeyboardAvoidingView>
            </Modal>
        </>
    )
}
