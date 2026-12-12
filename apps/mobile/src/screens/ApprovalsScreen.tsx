import type { PublicationApprovalRequest } from '@postdot/client'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { RefreshControl, ScrollView, Text, View } from 'react-native'

import {
    AppButton,
    CadenceConfirm,
    Card,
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
    isTimeoutError,
    listApprovalRequests,
    listPublications,
    MobileApiError,
    rejectRequest,
    type CadenceConflictError,
} from '../lib/api'
import {
    formatDateTime,
    parseDateTimeInput,
    scheduleErrorKey,
    toDateTimeInputValue,
} from '../lib/dates'
import type { QueuePublication } from '../lib/queue'
import { publicationTitle } from '../lib/queue'
import { useApp } from '../lib/state'

export function ApprovalsScreen() {
    const { t, client, projectId, theme, expireSession } = useApp()
    const [requests, setRequests] = useState<readonly PublicationApprovalRequest[] | null>(null)
    const [publications, setPublications] = useState<ReadonlyMap<string, QueuePublication>>(
        new Map()
    )
    const [error, setError] = useState<'error' | 'timeout' | null>(null)
    const [refreshing, setRefreshing] = useState(false)

    const load = useCallback(async () => {
        if (client === null || projectId === null) return
        try {
            const [loadedRequests, loadedPublications] = await Promise.all([
                listApprovalRequests(client, projectId),
                listPublications(client, projectId),
            ])
            setRequests(loadedRequests)
            setPublications(new Map(loadedPublications.map(item => [item.id, item])))
            setError(null)
        } catch (caught) {
            if (isAuthenticationError(caught)) {
                void expireSession()
                return
            }
            setError(isTimeoutError(caught) ? 'timeout' : 'error')
        }
    }, [client, projectId, expireSession])

    useEffect(() => {
        void load()
    }, [load])

    async function refresh() {
        setRefreshing(true)
        await load()
        setRefreshing(false)
    }

    return (
        <Screen>
            <ScrollView
                contentContainerStyle={{ padding: 16, paddingBottom: 32, gap: 16 }}
                refreshControl={
                    <RefreshControl
                        refreshing={refreshing}
                        onRefresh={() => void refresh()}
                        tintColor={theme.action}
                    />
                }>
                <TitleRow title={t('approvals_title')} />
                {requests === null && !error ? <LoadingRow label={t('common_loading')} /> : null}
                {error ? (
                    <ErrorBanner
                        message={
                            error === 'timeout' ? t('request_timeout') : t('queue_load_failed')
                        }
                        onRetry={() => void load()}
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
                        onDecided={() => void load()}
                    />
                ))}
            </ScrollView>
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
    const [confirmReject, setConfirmReject] = useState(false)
    const [message, setMessage] = useState<string | null>(null)
    const [failed, setFailed] = useState(false)
    const [cadence, setCadence] = useState<{
        readonly conflict: CadenceConflictError
        readonly input: {
            readonly scheduledAt?: number
            readonly publishNow?: boolean
        }
    } | null>(null)
    const [newTime, setNewTime] = useState<string | null>(null)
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
        setMessage(null)
        try {
            await approveRequest(client, projectId, request.publicationId, input)
            setMessage(t('approval_done_approved'))
            setCadence(null)
            setNewTime(null)
            setScheduleError(null)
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
                setNewTime(toDateTimeInputValue(nextHour, projectTimeZone))
                setScheduleError(t('approval_time_invalid'))
                return false
            }
            setFailed(true)
            return false
        } finally {
            setBusy(false)
        }
    }

    async function decide(action: 'approve' | 'publishNow' | 'reject') {
        if (client === null || projectId === null) return
        if (action === 'approve') {
            await performApprove({ scheduledAt: request.proposedScheduledAt })
            return
        }
        if (action === 'publishNow') {
            await performApprove({ publishNow: true })
            return
        }
        setBusy(true)
        setFailed(false)
        setMessage(null)
        try {
            await rejectRequest(client, projectId, request.publicationId, note)
            setMessage(t('approval_done_rejected'))
            onDecided()
        } catch (caught) {
            if (isAuthenticationError(caught)) {
                void expireSession()
                return
            }
            setFailed(true)
        } finally {
            setBusy(false)
            setConfirmReject(false)
        }
    }

    async function scheduleWithNewTime() {
        if (newTime === null) return
        const parsed = parseDateTimeInput(newTime, projectTimeZone)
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
        <Card>
            <Text
                style={{ color: theme.foreground, fontSize: 16, fontWeight: '600' }}
                numberOfLines={2}>
                {title.length > 0 ? title : t('approval_requests_title')}
            </Text>
            {publication !== undefined ? (
                <MutedText numberOfLines={2}>
                    {publication.sourceExcerpt ?? publication.channelName}
                </MutedText>
            ) : null}
            <MutedText>
                {`${t('approval_proposed_for')} ${formatDateTime(locale, request.proposedScheduledAt, projectTimeZone)}`}
                {publication !== undefined ? ` · ${publication.channelName}` : ''}
            </MutedText>
            <TextField
                label={t('approval_note_label')}
                value={note}
                onChangeText={setNote}
                hint={t('approval_note_hint')}
            />
            {message !== null ? (
                <Text
                    accessibilityLiveRegion="polite"
                    style={{ color: theme.foreground, fontSize: 14 }}>
                    {message}
                </Text>
            ) : null}
            {failed ? <ErrorBanner message={t('approval_action_failed')} /> : null}
            {cadence !== null ? (
                <CadenceConfirm
                    warnings={cadence.conflict.warnings}
                    busy={busy}
                    onConfirm={() => void confirmCadence()}
                    onCancel={() => setCadence(null)}
                />
            ) : null}
            {newTime !== null ? (
                <View style={{ gap: 8 }}>
                    {scheduleError !== null ? <ErrorBanner message={scheduleError} /> : null}
                    <TextField
                        label={t('schedule_date_label')}
                        value={newTime}
                        onChangeText={setNewTime}
                        hint="YYYY-MM-DD HH:mm"
                        testID="approval-new-time"
                    />
                    <AppButton
                        label={t('approval_schedule_new_time')}
                        disabled={busy}
                        onPress={() => void scheduleWithNewTime()}
                    />
                </View>
            ) : null}
            <AppButton
                label={t('approval_requests_approve')}
                icon="check"
                disabled={busy}
                onPress={() => void decide('approve')}
            />
            <AppButton
                label={t('approval_requests_publish_now')}
                variant="secondary"
                disabled={busy}
                onPress={() => void decide('publishNow')}
            />
            {confirmReject ? (
                <View style={{ gap: 8 }}>
                    <Text style={{ color: theme.foreground, fontSize: 14 }}>
                        {t('approval_reject_confirm')}
                    </Text>
                    <AppButton
                        label={t('approval_requests_reject')}
                        variant="destructive"
                        disabled={busy}
                        onPress={() => void decide('reject')}
                    />
                    <AppButton
                        label={t('common_cancel')}
                        variant="quiet"
                        disabled={busy}
                        onPress={() => setConfirmReject(false)}
                    />
                </View>
            ) : (
                <AppButton
                    label={t('approval_requests_reject')}
                    variant="quiet"
                    disabled={busy}
                    onPress={() => setConfirmReject(true)}
                />
            )}
        </Card>
    )
}
