import type { Channel } from '@postdot/client'
import { useState } from 'react'
import { Linking, Pressable, Text, View } from 'react-native'

import { publishedUrlDecision, type CadenceConflictError } from '../lib/api'
import { askName } from '../lib/ask'
import {
    formatLocaleNumber,
    scheduleErrorKey,
    timestampFromCivil,
    type CivilDateTime,
} from '../lib/dates'
import type { MessageKey } from '../lib/i18n'
import type {
    ReconcileAmbiguousInput,
    UncertainPlatformAction,
    UncertainPlatformActionKind,
} from '../lib/post-actions-api'
import { useApp } from '../lib/state'
import { contentTextStyle } from '../lib/text-direction'
import { fontFor, RADIUS } from '../lib/theme'
import { ActionButton } from './primitives/ActionButton'
import { GroupedSection } from './primitives/GroupedSection'
import { channelPicture } from './primitives/menu-types'
import { MenuRow } from './primitives/MenuRow'
import { TextField } from './primitives/TextField'
import { CadenceConfirm, DateTimePickerFields, ErrorBanner } from './ui'

/**
 * Shown directly inside the publication sheet when a delivery is ambiguous:
 * asks whether the post went out on the platform (with its provider ID and
 * optional link) or failed so it can be retried.
 */
export function AmbiguousOutcomePanel({
    busy,
    error,
    threadMessage,
    onResolve,
    onDirtyChange,
}: {
    readonly busy: boolean
    readonly error: string | null
    readonly threadMessage: { readonly position: number; readonly needsCid: boolean } | null
    readonly onResolve: (input: ReconcileAmbiguousInput) => Promise<void>
    readonly onDirtyChange: (dirty: boolean) => void
}) {
    const { say, theme, locale } = useApp()
    const [externalId, setExternalId] = useState('')
    const [externalUrl, setExternalUrl] = useState('')
    const [externalCid, setExternalCid] = useState('')
    const [idError, setIdError] = useState<string | null>(null)
    const [urlError, setUrlError] = useState<string | null>(null)

    function updateDirty(nextId: string, nextUrl: string, nextCid: string) {
        onDirtyChange(
            nextId.trim().length > 0 || nextUrl.trim().length > 0 || nextCid.trim().length > 0
        )
    }

    function submit(resolution: 'published' | 'failed') {
        if (busy) return
        if (resolution === 'published') {
            const trimmedId = externalId.trim()
            if (trimmedId === '') {
                setIdError(say('publication_outcome_external_id_required'))
                return
            }
            const link = publishedUrlDecision(externalUrl)
            if (link.kind === 'refuse') {
                setUrlError(say('publication_outcome_external_url_invalid'))
                return
            }
            setIdError(null)
            setUrlError(null)
            void onResolve({
                resolution: 'published',
                externalId: trimmedId,
                ...(link.externalUrl === undefined ? {} : { externalUrl: link.externalUrl }),
                ...(threadMessage !== null
                    ? {
                          threadMessagePosition: threadMessage.position,
                          ...(externalCid.trim() !== '' ? { externalCid: externalCid.trim() } : {}),
                      }
                    : {}),
            })
            return
        }
        setIdError(null)
        setUrlError(null)
        void onResolve({
            resolution: 'failed',
            ...(threadMessage !== null
                ? { threadMessagePosition: threadMessage.position }
                : { errorMessage: say('publication_outcome_marked_failed') }),
        })
    }

    return (
        <View
            style={{
                gap: 12,
                padding: 14,
                borderRadius: RADIUS,
                borderCurve: 'continuous',
                backgroundColor: theme.recessed,
                borderWidth: 1,
                borderColor: theme.attention,
            }}>
            <View style={{ gap: 4 }}>
                <Text
                    style={{
                        color: theme.ink,
                        fontFamily: fontFor(600, locale),
                        fontSize: 15,
                    }}>
                    {say('publication_outcome_title')}
                </Text>
                <Text
                    style={{
                        color: theme.muted,
                        fontFamily: fontFor(400, locale),
                        fontSize: 13,
                        lineHeight: 19,
                    }}>
                    {threadMessage !== null
                        ? say('thread_review_help', {
                              number: formatLocaleNumber(locale, threadMessage.position + 1),
                          })
                        : say('publication_outcome_ambiguous_description')}
                </Text>
            </View>
            <TextField
                label={say('publication_outcome_external_id_label')}
                placeholder={say('publication_outcome_external_id_placeholder')}
                value={externalId}
                onChangeText={next => {
                    setExternalId(next)
                    setIdError(null)
                    updateDirty(next, externalUrl, externalCid)
                }}
                error={idError ?? undefined}
                editable={!busy}
                ltr
            />
            <TextField
                label={say('publication_outcome_external_url_label')}
                placeholder={say('publication_outcome_external_url_placeholder')}
                value={externalUrl}
                onChangeText={next => {
                    setExternalUrl(next)
                    setUrlError(null)
                    updateDirty(externalId, next, externalCid)
                }}
                error={urlError ?? undefined}
                editable={!busy}
                keyboardType="url"
                ltr
            />
            {threadMessage?.needsCid ? (
                <TextField
                    label={say('thread_cid')}
                    value={externalCid}
                    onChangeText={next => {
                        setExternalCid(next)
                        updateDirty(externalId, externalUrl, next)
                    }}
                    editable={!busy}
                    ltr
                />
            ) : null}
            {error !== null ? <ErrorBanner message={error} /> : null}
            <View style={{ gap: 8 }}>
                <ActionButton
                    label={
                        threadMessage !== null
                            ? say('thread_confirm_sent')
                            : say('publication_outcome_mark_published')
                    }
                    icon="check"
                    loading={busy}
                    disabled={busy}
                    onPress={() => submit('published')}
                />
                <ActionButton
                    label={
                        threadMessage !== null
                            ? say('thread_confirm_not_sent')
                            : say('publication_outcome_mark_failed')
                    }
                    variant="destructive"
                    disabled={busy}
                    onPress={() => submit('failed')}
                />
            </View>
        </View>
    )
}

function platformActionLabel(
    say: ReturnType<typeof useApp>['say'],
    attempt: UncertainPlatformAction
): string {
    switch (attempt.action) {
        case 'pin':
            return attempt.requestedActive
                ? say('platform_review_pin')
                : say('platform_review_unpin')
        case 'like':
            return attempt.requestedActive
                ? say('platform_review_like')
                : say('platform_review_unlike')
        case 'repost':
            return attempt.requestedActive
                ? say('platform_review_repost')
                : say('platform_review_undo_repost')
        case 'edit':
            return say('platform_review_edit')
        case 'remove':
            return say('platform_review_remove')
        case 'comment':
            return say('platform_review_comment')
        case 'reply':
            return say('platform_review_reply')
        case 'quote':
            return say('platform_review_quote')
    }
}

function actionAcceptsExternalId(attempt: UncertainPlatformAction): boolean {
    const kind: UncertainPlatformActionKind = attempt.action
    return (
        kind === 'comment' ||
        kind === 'reply' ||
        kind === 'quote' ||
        (kind === 'repost' && attempt.requestedActive === true)
    )
}

/**
 * Inline review block for uncertain platform actions (edit, pin, remove, etc.),
 * so the person can check the platform and record what happened without opening
 * another sheet.
 */
export function UncertainPlatformActionsPanel({
    actions,
    externalUrl,
    busy,
    error,
    onResolve,
}: {
    readonly actions: readonly UncertainPlatformAction[]
    readonly externalUrl: string | null
    readonly busy: boolean
    readonly error: string | null
    readonly onResolve: (input: {
        readonly action: UncertainPlatformActionKind
        readonly attemptId: string
        readonly observed: 'done' | 'not_done'
        readonly externalId?: string
        readonly externalUrl?: string
    }) => Promise<void>
}) {
    const { say, theme, locale } = useApp()
    if (actions.length === 0) return null

    function markDone(attempt: UncertainPlatformAction) {
        if (busy) return
        if (attempt.action === 'quote') {
            askName(
                {
                    title: say('publication_outcome_external_id_label'),
                    detail: say('platform_review_instruction'),
                    placeholder: say('publication_outcome_external_id_placeholder'),
                    value: '',
                    maxLength: 2048,
                    yes: say('platform_review_done'),
                    no: say('common_cancel'),
                    validate: value =>
                        value.trim() === ''
                            ? say('publication_outcome_external_id_required')
                            : null,
                },
                externalId => {
                    askName(
                        {
                            title: say('publication_outcome_external_url_label'),
                            placeholder: say('publication_outcome_external_url_placeholder'),
                            value: '',
                            maxLength: 2048,
                            allowEmpty: true,
                            keyboardType: 'url',
                            yes: say('platform_review_done'),
                            no: say('common_cancel'),
                            validate: value => {
                                const decision = publishedUrlDecision(value)
                                return decision.kind === 'refuse'
                                    ? say('publication_outcome_external_url_invalid')
                                    : null
                            },
                        },
                        quoteUrl => {
                            void onResolve({
                                action: attempt.action,
                                attemptId: attempt.id,
                                observed: 'done',
                                externalId,
                                ...(quoteUrl !== '' ? { externalUrl: quoteUrl } : {}),
                            })
                        }
                    )
                }
            )
            return
        }
        if (actionAcceptsExternalId(attempt)) {
            askName(
                {
                    title: say('platform_review_external_id'),
                    detail: say('platform_review_instruction'),
                    value: '',
                    maxLength: 2048,
                    allowEmpty: true,
                    yes: say('platform_review_done'),
                    no: say('common_cancel'),
                },
                externalId => {
                    void onResolve({
                        action: attempt.action,
                        attemptId: attempt.id,
                        observed: 'done',
                        ...(externalId !== '' ? { externalId } : {}),
                    })
                }
            )
            return
        }
        void onResolve({
            action: attempt.action,
            attemptId: attempt.id,
            observed: 'done',
        })
    }

    return (
        <View
            style={{
                gap: 10,
                padding: 14,
                borderRadius: RADIUS,
                borderCurve: 'continuous',
                backgroundColor: theme.recessed,
                borderWidth: 1,
                borderColor: theme.attention,
            }}>
            <Text
                style={{
                    color: theme.ink,
                    fontFamily: fontFor(600, locale),
                    fontSize: 15,
                }}>
                {say('platform_review_title')}
            </Text>
            {externalUrl !== null ? (
                <Pressable
                    accessibilityRole="link"
                    accessibilityLabel={say('platform_review_open')}
                    onPress={() => void Linking.openURL(externalUrl).catch(() => undefined)}
                    style={{ minHeight: 44, justifyContent: 'center' }}>
                    <Text
                        style={{
                            color: theme.accent,
                            fontFamily: fontFor(500, locale),
                            fontSize: 14,
                        }}>
                        {say('platform_review_open')}
                    </Text>
                </Pressable>
            ) : null}
            {actions.map(attempt => (
                <View key={`${attempt.action}:${attempt.id}`} style={{ gap: 8 }}>
                    <Text
                        style={{
                            color: theme.ink,
                            fontFamily: fontFor(500, locale),
                            fontSize: 14,
                        }}>
                        {platformActionLabel(say, attempt)}
                    </Text>
                    <Text
                        style={{
                            color: theme.muted,
                            fontFamily: fontFor(400, locale),
                            fontSize: 13,
                            lineHeight: 18,
                        }}>
                        {attempt.action === 'remove'
                            ? say('platform_review_remove_instruction')
                            : say('platform_review_instruction')}
                    </Text>
                    {attempt.text !== null && attempt.text.trim() !== '' ? (
                        <Text
                            numberOfLines={3}
                            style={{
                                color: theme.muted,
                                fontFamily: fontFor(400, locale),
                                fontSize: 13,
                                ...contentTextStyle(attempt.text),
                            }}>
                            {attempt.text}
                        </Text>
                    ) : null}
                    <View style={{ gap: 8 }}>
                        <ActionButton
                            label={say('platform_review_done')}
                            variant="secondary"
                            loading={busy}
                            disabled={busy}
                            onPress={() => markDone(attempt)}
                        />
                        <ActionButton
                            label={say('platform_review_not_done')}
                            variant="ghost"
                            disabled={busy}
                            onPress={() =>
                                void onResolve({
                                    action: attempt.action,
                                    attemptId: attempt.id,
                                    observed: 'not_done',
                                })
                            }
                        />
                    </View>
                </View>
            ))}
            {error !== null ? <ErrorBanner message={error} /> : null}
        </View>
    )
}

/** Inline picker to submit an unscheduled draft for human approval. */
export function SubmitApprovalPanel({
    channelName,
    civil,
    onChangeCivil,
    busy,
    projectTimeZone,
    onSubmit,
    onCancel,
}: {
    /** A request is for one channel of the post, so it says which. */
    readonly channelName: string
    readonly civil: CivilDateTime
    readonly onChangeCivil: (next: CivilDateTime) => void
    readonly busy: boolean
    readonly projectTimeZone: string
    readonly onSubmit: (proposedScheduledAt: number) => Promise<void>
    readonly onCancel: () => void
}) {
    const { say, t, theme, locale } = useApp()
    const [timeError, setTimeError] = useState<MessageKey | null>(null)

    function submit() {
        if (busy) return
        const parsed = timestampFromCivil(civil, projectTimeZone)
        if (typeof parsed !== 'number') {
            setTimeError(scheduleErrorKey(parsed))
            return
        }
        if (parsed <= Date.now()) {
            setTimeError('schedule_error_past')
            return
        }
        setTimeError(null)
        void onSubmit(parsed)
    }

    return (
        <View style={{ gap: 10 }}>
            <Text
                style={{
                    color: theme.ink,
                    fontFamily: fontFor(600, locale),
                    fontSize: 15,
                }}>
                {say('assistant_action_submit_for_approval')}
            </Text>
            <Text
                style={{
                    color: theme.muted,
                    fontFamily: fontFor(400, locale),
                    fontSize: 13,
                    ...contentTextStyle(channelName),
                }}>
                {channelName}
            </Text>
            <DateTimePickerFields
                civil={civil}
                onChange={next => {
                    setTimeError(null)
                    onChangeCivil(next)
                }}
                disabled={busy}
            />
            {timeError !== null ? (
                <Text
                    accessibilityLiveRegion="polite"
                    style={{
                        color: theme.danger,
                        fontFamily: fontFor(400, locale),
                        fontSize: 13,
                    }}>
                    {t(timeError)}
                </Text>
            ) : null}
            <View style={{ flexDirection: 'row', gap: 10 }}>
                <ActionButton
                    label={say('assistant_action_submit_for_approval')}
                    loading={busy}
                    disabled={busy}
                    onPress={submit}
                    style={{ flex: 1 }}
                />
                <ActionButton
                    label={say('common_cancel')}
                    variant="ghost"
                    disabled={busy}
                    onPress={onCancel}
                />
            </View>
        </View>
    )
}

/** Inline channel chooser to move future work to another active channel. */
export function MoveChannelPanel({
    targets,
    initialMode,
    busy,
    cadenceConflict,
    onMove,
    onDismissCadence,
    onCancel,
}: {
    readonly targets: readonly Channel[]
    readonly initialMode: 'manual' | 'automatic'
    readonly busy: boolean
    readonly cadenceConflict: CadenceConflictError | null
    readonly onMove: (
        target: Channel,
        deliveryMode: 'manual' | 'automatic',
        cadenceConfirmation?: string
    ) => Promise<void>
    readonly onDismissCadence: () => void
    readonly onCancel: () => void
}) {
    const { say, theme, locale } = useApp()
    const [targetId, setTargetId] = useState<string>(targets[0]?.id ?? '')
    const selected = targets.find(channel => channel.id === targetId) ?? targets[0] ?? null
    const automaticAvailable = selected !== null && selected.executionMode !== 'manual'
    const [mode, setMode] = useState<'manual' | 'automatic'>(
        automaticAvailable ? initialMode : 'manual'
    )
    const effectiveMode: 'manual' | 'automatic' = automaticAvailable ? mode : 'manual'

    return (
        <View style={{ gap: 10 }}>
            <View style={{ gap: 4 }}>
                <Text
                    style={{
                        color: theme.ink,
                        fontFamily: fontFor(600, locale),
                        fontSize: 15,
                    }}>
                    {say('publication_move_title')}
                </Text>
                <Text
                    style={{
                        color: theme.muted,
                        fontFamily: fontFor(400, locale),
                        fontSize: 13,
                        lineHeight: 19,
                    }}>
                    {say('publication_move_description')}
                </Text>
            </View>
            {selected !== null ? (
                <GroupedSection>
                    <MenuRow
                        label={say('publication_move_channel')}
                        value={selected.name}
                        groups={[
                            targets.map(channel => ({
                                id: channel.id,
                                label: channel.name,
                                picture: channelPicture(channel),
                                selected: channel.id === selected.id,
                                onPress: () => {
                                    setTargetId(channel.id)
                                    if (channel.executionMode === 'manual') setMode('manual')
                                },
                            })),
                        ]}
                    />
                    {automaticAvailable ? (
                        <MenuRow
                            label={say('publication_move_mode')}
                            value={
                                effectiveMode === 'automatic'
                                    ? say('publication_move_mode_automatic')
                                    : say('publication_move_mode_manual')
                            }
                            groups={[
                                [
                                    {
                                        id: 'automatic',
                                        label: say('publication_move_mode_automatic'),
                                        selected: effectiveMode === 'automatic',
                                        onPress: () => setMode('automatic'),
                                    },
                                    {
                                        id: 'manual',
                                        label: say('publication_move_mode_manual'),
                                        selected: effectiveMode === 'manual',
                                        onPress: () => setMode('manual'),
                                    },
                                ],
                            ]}
                        />
                    ) : null}
                </GroupedSection>
            ) : (
                <Text
                    style={{
                        color: theme.muted,
                        fontFamily: fontFor(400, locale),
                        fontSize: 13,
                    }}>
                    {say('publication_move_no_channels')}
                </Text>
            )}
            {selected !== null && !automaticAvailable ? (
                <Text
                    style={{
                        color: theme.muted,
                        fontFamily: fontFor(400, locale),
                        fontSize: 13,
                    }}>
                    {say('publication_move_manual')}
                </Text>
            ) : null}
            {cadenceConflict !== null && selected !== null ? (
                <CadenceConfirm
                    warnings={cadenceConflict.warnings}
                    busy={busy}
                    onConfirm={() =>
                        void onMove(selected, effectiveMode, cadenceConflict.confirmation)
                    }
                    onCancel={onDismissCadence}
                />
            ) : null}
            <View style={{ flexDirection: 'row', gap: 10 }}>
                <ActionButton
                    label={say('publication_move_confirm')}
                    loading={busy}
                    disabled={busy || selected === null}
                    onPress={() => {
                        if (selected !== null) void onMove(selected, effectiveMode)
                    }}
                    style={{ flex: 1 }}
                />
                <ActionButton
                    label={say('common_cancel')}
                    variant="ghost"
                    disabled={busy}
                    onPress={onCancel}
                />
            </View>
        </View>
    )
}
