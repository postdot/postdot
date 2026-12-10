import type { PublicationApprovalRequest } from '@postdot/client'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { RefreshControl, ScrollView, Text, View } from 'react-native'

import {
    AppButton,
    Card,
    EmptyState,
    ErrorBanner,
    LoadingRow,
    MutedText,
    Screen,
    TextField,
    TitleRow,
} from '../components/ui'
import { approveRequest, listApprovalRequests, listPublications, rejectRequest } from '../lib/api'
import { formatDateTime } from '../lib/dates'
import type { QueuePublication } from '../lib/queue'
import { publicationTitle } from '../lib/queue'
import { useApp } from '../lib/state'

export function ApprovalsScreen() {
    const { t, client, projectId, theme } = useApp()
    const [requests, setRequests] = useState<readonly PublicationApprovalRequest[] | null>(null)
    const [publications, setPublications] = useState<ReadonlyMap<string, QueuePublication>>(
        new Map()
    )
    const [error, setError] = useState(false)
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
            setError(false)
        } catch {
            setError(true)
        }
    }, [client, projectId])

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
                    <ErrorBanner message={t('queue_load_failed')} onRetry={() => void load()} />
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
    const { t, client, projectId, theme, locale } = useApp()
    const [note, setNote] = useState('')
    const [busy, setBusy] = useState(false)
    const [confirmReject, setConfirmReject] = useState(false)
    const [message, setMessage] = useState<string | null>(null)
    const [failed, setFailed] = useState(false)

    const title = useMemo(
        () => (publication !== undefined ? publicationTitle(publication) : ''),
        [publication]
    )

    async function decide(action: 'approve' | 'publishNow' | 'reject') {
        if (client === null || projectId === null) return
        setBusy(true)
        setFailed(false)
        setMessage(null)
        try {
            if (action === 'approve') {
                await approveRequest(client, projectId, request.publicationId, {
                    scheduledAt: request.proposedScheduledAt,
                })
                setMessage(t('approval_done_approved'))
            } else if (action === 'publishNow') {
                await approveRequest(client, projectId, request.publicationId, { publishNow: true })
                setMessage(t('approval_done_approved'))
            } else {
                await rejectRequest(client, projectId, request.publicationId, note)
                setMessage(t('approval_done_rejected'))
            }
            onDecided()
        } catch {
            setFailed(true)
        } finally {
            setBusy(false)
            setConfirmReject(false)
        }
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
                {`${t('approval_proposed_for')} ${formatDateTime(locale, request.proposedScheduledAt)}`}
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
            <AppButton
                label={t('approval_requests_approve')}
                icon="checkCircle"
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
