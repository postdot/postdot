import * as Haptics from 'expo-haptics'
import { useState } from 'react'
import { Text, View } from 'react-native'

import {
    approveRequest,
    isAuthenticationError,
    isCadenceConflict,
    isInsufficientApiKeyError,
    isSelfApprovalForbidden,
    MobileApiError,
    rejectRequest,
    type CadenceConflictError,
    type PendingApprovalRequest,
} from '../../lib/api'
import { hasDiscardableInput } from '../../lib/compose-draft'
import {
    civilFromTimestamp,
    scheduleErrorKey,
    timestampFromCivil,
    type CivilDateTime,
} from '../../lib/dates'
import { useApp } from '../../lib/state'
import { fontFor } from '../../lib/theme'
import { ActionButton } from '../primitives/ActionButton'
import { BottomSheet } from '../primitives/BottomSheet'
import { ButtonGroup, IconButtonFace } from '../primitives/ButtonGroup'
import { Menu } from '../primitives/Menu'
import { TextField } from '../primitives/TextField'
import { CadenceConfirm, ConfirmSubject, DateTimePickerFields, ErrorBanner } from '../ui'
import {
    approvalCanDecide,
    approvalNewTimeSeed,
    approvalRequestedByCaller,
    approvalTimePassed,
} from './approval-card'

function successTick() {
    if (process.env.EXPO_OS !== 'web') {
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(
            () => undefined
        )
    }
}

/**
 * What a person can answer to one request, in the list and on the post's own page. Give it the
 * request's id as `key`: a typed note or a chosen time never passes to the next request.
 */
export function ApprovalDecision({
    request,
    channelName,
    subjectDetail,
    onDecided,
}: {
    readonly request: PendingApprovalRequest
    readonly channelName: string
    readonly subjectDetail?: string
    readonly onDecided: () => void
}) {
    const { t, client, projectId, theme, locale, projectTimeZone, expireSession } = useApp()
    const [note, setNote] = useState('')
    const [busy, setBusy] = useState(false)
    const [rejectOpen, setRejectOpen] = useState(false)
    const [noteDiscardOpen, setNoteDiscardOpen] = useState(false)
    const [message, setMessage] = useState<string | null>(null)
    const [failed, setFailed] = useState(false)
    const [selfForbidden, setSelfForbidden] = useState(false)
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

    async function performApprove(input: {
        readonly scheduledAt?: number
        readonly publishNow?: boolean
        readonly cadenceConfirmation?: string
    }): Promise<boolean> {
        if (client === null || projectId === null) return false
        setBusy(true)
        setFailed(false)
        setSelfForbidden(false)
        setCapabilityBlocked(false)
        setMessage(null)
        try {
            await approveRequest(client, projectId, request.publicationId, input)
            successTick()
            setMessage(t('approval_done_approved'))
            setCadence(null)
            setCivil(null)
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
                setCivil(civilFromTimestamp(nextHour, projectTimeZone))
                setScheduleError(t('approval_time_invalid'))
                return false
            }
            if (isInsufficientApiKeyError(caught)) {
                setCapabilityBlocked(true)
                return false
            }
            if (isSelfApprovalForbidden(caught)) {
                setSelfForbidden(true)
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
        setSelfForbidden(false)
        setCapabilityBlocked(false)
        setMessage(null)
        try {
            await rejectRequest(client, projectId, request.publicationId, note)
            setMessage(t('approval_done_rejected'))
            setCivil(null)
            setScheduleError(null)
            setNoteDiscardOpen(false)
            setRejectOpen(false)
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
            if (isSelfApprovalForbidden(caught)) {
                setSelfForbidden(true)
                return
            }
            setFailed(true)
        } finally {
            setBusy(false)
        }
    }

    function closeReject() {
        if (busy) return
        // A typed rejection note is worth asking about before it is lost:
        // Cancel first cancels an open question, then asks.
        if (noteDiscardOpen) {
            setNoteDiscardOpen(false)
            return
        }
        if (hasDiscardableInput(note)) {
            setNoteDiscardOpen(true)
            return
        }
        setRejectOpen(false)
        setFailed(false)
    }

    function discardNoteAndClose() {
        setNoteDiscardOpen(false)
        setNote('')
        setRejectOpen(false)
        setFailed(false)
    }

    function openReject() {
        setFailed(false)
        setCapabilityBlocked(false)
        setRejectOpen(true)
    }

    /**
     * Approving at a new time without waiting for the server to refuse the
     * proposed one: the picker opens on a time that can still be used.
     */
    function openNewTime() {
        setFailed(false)
        setCapabilityBlocked(false)
        setScheduleError(null)
        setCivil(
            civilFromTimestamp(approvalNewTimeSeed(request.proposedScheduledAt), projectTimeZone)
        )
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

    // A proposed time that has gone by cannot be approved as it stands: the first
    // action leads to a time that can be used.
    const canDecide = approvalCanDecide(request)
    const proposedPassed = approvalTimePassed(request.proposedScheduledAt)
    const primaryLabel = proposedPassed
        ? t('approval_schedule_new_time')
        : t('approval_requests_approve')

    return (
        <View style={{ gap: 12 }}>
            {message !== null ? (
                <Text
                    accessibilityLiveRegion="polite"
                    style={{
                        color: theme.ink,
                        fontFamily: fontFor(400, locale),
                        fontSize: 14,
                    }}>
                    {message}
                </Text>
            ) : null}
            {failed && !rejectOpen ? <ErrorBanner message={t('approval_action_failed')} /> : null}
            {selfForbidden && !rejectOpen ? (
                <ErrorBanner message={t('approval_self_forbidden')} />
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
            {!canDecide ? (
                <Text
                    style={{
                        color: theme.muted,
                        fontFamily: fontFor(400, locale),
                        fontSize: 13,
                    }}>
                    {t(
                        approvalRequestedByCaller(request)
                            ? 'approval_self_forbidden'
                            : 'approval_waiting_hint'
                    )}
                </Text>
            ) : civil !== null ? (
                <View style={{ gap: 8 }}>
                    {scheduleError !== null ? <ErrorBanner message={scheduleError} /> : null}
                    <DateTimePickerFields civil={civil} onChange={setCivil} disabled={busy} />
                    <ActionButton
                        label={t('approval_requests_approve')}
                        icon="check"
                        loading={busy}
                        disabled={busy}
                        onPress={() => void scheduleWithNewTime()}
                    />
                    <ActionButton
                        label={t('approval_requests_reject')}
                        variant="secondary"
                        disabled={busy}
                        onPress={openReject}
                    />
                    <ActionButton
                        label={t('common_cancel')}
                        variant="ghost"
                        disabled={busy}
                        onPress={() => {
                            setCivil(null)
                            setScheduleError(null)
                        }}
                    />
                </View>
            ) : (
                <>
                    <ButtonGroup>
                        <ActionButton
                            label={primaryLabel}
                            icon="check"
                            loading={busy}
                            disabled={busy}
                            style={{ flex: 1.55, paddingHorizontal: 12 }}
                            onPress={() => {
                                if (proposedPassed) openNewTime()
                                else void decide('approve')
                            }}
                        />
                        <ActionButton
                            label={t('approval_requests_reject')}
                            variant="secondary"
                            disabled={busy}
                            style={{ flex: 0.9 }}
                            onPress={openReject}
                        />
                        <Menu
                            label={t('approval_more_actions')}
                            disabled={busy}
                            groups={[
                                [
                                    {
                                        id: 'now',
                                        icon: 'upload',
                                        label: t('approval_requests_publish_now'),
                                        onPress: () => void decide('publishNow'),
                                    },
                                    ...(proposedPassed
                                        ? []
                                        : [
                                              {
                                                  id: 'time',
                                                  icon: 'clock' as const,
                                                  label: t('approval_change_time'),
                                                  onPress: openNewTime,
                                              },
                                          ]),
                                ],
                            ]}>
                            <IconButtonFace icon="dots" disabled={busy} />
                        </Menu>
                    </ButtonGroup>
                </>
            )}

            <BottomSheet
                visible={rejectOpen}
                onClose={closeReject}
                title={t('approval_reject_confirm')}
                canDismiss={() => {
                    // Drag, backdrop and Back pass here first: a typed note
                    // holds the sheet back and asks instead of vanishing.
                    if (busy) return false
                    if (noteDiscardOpen) return false
                    if (hasDiscardableInput(note)) {
                        setNoteDiscardOpen(true)
                        return false
                    }
                    return true
                }}
                onCloseRequest={() => {
                    if (noteDiscardOpen) {
                        setNoteDiscardOpen(false)
                        return true
                    }
                    return false
                }}
                scrollToEndOnOpen={noteDiscardOpen}>
                <ConfirmSubject title={channelName} detail={subjectDetail} />
                <TextField
                    label={t('approval_note_label')}
                    value={note}
                    onChangeText={setNote}
                    hint={t('approval_note_hint')}
                    editable={!busy}
                />
                {failed ? <ErrorBanner message={t('approval_action_failed')} /> : null}
                {selfForbidden ? <ErrorBanner message={t('approval_self_forbidden')} /> : null}
                {capabilityBlocked ? (
                    <ErrorBanner message={t('approval_missing_capability')} />
                ) : null}
                {noteDiscardOpen ? (
                    <View style={{ gap: 8 }}>
                        <ConfirmSubject
                            title={t('approval_discard_note_title')}
                            detail={t('approval_discard_note_detail')}
                        />
                        <View style={{ gap: 10 }}>
                            <ActionButton
                                label={t('common_keep_editing')}
                                variant="secondary"
                                onPress={() => setNoteDiscardOpen(false)}
                            />
                            <ActionButton
                                label={t('common_discard')}
                                variant="destructive"
                                onPress={discardNoteAndClose}
                            />
                        </View>
                    </View>
                ) : null}
                <ActionButton
                    label={t('approval_requests_reject')}
                    variant="destructive"
                    loading={busy}
                    disabled={busy}
                    onPress={() => void submitReject()}
                />
                <ActionButton
                    label={t('common_cancel')}
                    variant="ghost"
                    disabled={busy}
                    onPress={closeReject}
                />
            </BottomSheet>
        </View>
    )
}
