import { useState } from 'react'
import { Pressable, Text, View } from 'react-native'

import {
    fillPlaceholders,
    publicationStateKey,
    readSharedApproval,
    type SharedApprovalCard,
} from '../lib/assistant'
import { approvalActionKey } from '../lib/assistant-actions'
import { formatDateTime } from '../lib/dates'
import { formatList } from '../lib/list-format'
import { useApp } from '../lib/state'
import { contentTextStyle } from '../lib/text-direction'
import { fontFor, RADIUS_SM } from '../lib/theme'
import { Gesture } from './assistant/Gesture'
import { ActionButton } from './primitives/ActionButton'

/**
 * One parked effect of the caller's own turn, rendered from the snapshot the
 * server pinned before parking it (ADR-105): the project, the post or draft,
 * the channel rows and the schedule it would touch. Approving sends the
 * decision the Studio card sends; the server rechecks the pinned target and
 * its revision when the effect runs, so a stale card is refused, not applied.
 */
export function AssistantApproval({
    approval,
    deciding,
    failed,
    onDecide,
}: {
    readonly approval: SharedApprovalCard
    readonly deciding: boolean
    readonly failed: boolean
    readonly onDecide: (decision: 'approve' | 'decline') => void
}) {
    const { say, t, theme, locale } = useApp()
    const [open, setOpen] = useState(false)
    const detail = readSharedApproval(approval.snapshot)
    const actionKey = approvalActionKey(approval.tool)
    const label = actionKey === null ? null : say(actionKey)
    const canApprove = detail !== null && label !== null

    if (detail === null) {
        return (
            <View style={[cardStyle(theme), { gap: 8 }]}>
                <Text style={{ color: theme.ink, fontFamily: fontFor(500, locale), fontSize: 13 }}>
                    {t('assistant_approval_unavailable')}
                </Text>
                <ActionButton
                    label={t('assistant_decline')}
                    variant="secondary"
                    loading={deciding}
                    disabled={deciding}
                    onPress={() => onDecide('decline')}
                />
                {failed ? <FailureLine /> : null}
            </View>
        )
    }

    const targets = open ? detail.targets : detail.targets.slice(0, 3)
    const hidden = detail.targets.length - targets.length

    return (
        <View style={[cardStyle(theme), { gap: 6 }]}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 38 }}>
                <Gesture gesture="waiting" on={theme.surface} />
                <Text
                    style={{
                        flex: 1,
                        color: theme.ink,
                        fontFamily: fontFor(500, locale),
                        fontSize: 14,
                    }}>
                    {label ?? t('assistant_approval_title')}
                </Text>
            </View>
            <Text
                numberOfLines={2}
                style={{
                    color: theme.muted,
                    fontFamily: fontFor(400, locale),
                    fontSize: 12,
                    ...contentTextStyle(detail.projectName),
                }}>
                {detail.projectName}
            </Text>
            {detail.otherProject ? (
                <Text
                    style={{
                        color: theme.attention,
                        fontFamily: fontFor(400, locale),
                        fontSize: 12,
                    }}>
                    {t('assistant_approval_other_project')}
                </Text>
            ) : null}
            {detail.postTitle !== null || detail.draftTitle !== null ? (
                <Text
                    style={{
                        color: theme.ink,
                        fontFamily: fontFor(500, locale),
                        fontSize: 14,
                        ...contentTextStyle(detail.postTitle ?? detail.draftTitle ?? ''),
                    }}>
                    {detail.postTitle ?? detail.draftTitle}
                </Text>
            ) : null}
            {targets.map(target => {
                const state = publicationStateKey(target.state)
                const line = formatList(locale, [
                    target.channelName,
                    state === null ? '' : t(state),
                    target.scheduledAt === null
                        ? ''
                        : formatDateTime(locale, target.scheduledAt, detail.timeZone),
                ])
                const title = target.title
                return (
                    <View key={target.id} style={{ gap: 1 }}>
                        {title !== null && title.length > 0 ? (
                            <Text
                                numberOfLines={2}
                                style={{
                                    color: theme.ink,
                                    fontFamily: fontFor(400, locale),
                                    fontSize: 13,
                                    ...contentTextStyle(title),
                                }}>
                                {title}
                            </Text>
                        ) : null}
                        <Text
                            numberOfLines={2}
                            style={{
                                color: theme.muted,
                                fontFamily: fontFor(400, locale),
                                fontSize: 12,
                                ...contentTextStyle(line),
                            }}>
                            {line}
                        </Text>
                    </View>
                )
            })}
            {hidden > 0 ? (
                <Pressable accessibilityRole="button" onPress={() => setOpen(true)} hitSlop={6}>
                    <Text
                        style={{
                            color: theme.action,
                            fontFamily: fontFor(500, locale),
                            fontSize: 12,
                        }}>
                        {fillPlaceholders(t('assistant_approval_more'), { count: `${hidden}` })}
                    </Text>
                </Pressable>
            ) : null}
            {detail.targetsTruncated ? (
                <Text
                    style={{ color: theme.muted, fontFamily: fontFor(400, locale), fontSize: 12 }}>
                    {t('assistant_approval_truncated')}
                </Text>
            ) : null}
            {detail.scheduledAt !== null ? (
                <Text
                    style={{ color: theme.muted, fontFamily: fontFor(400, locale), fontSize: 12 }}>
                    {fillPlaceholders(t('assistant_new_time'), {
                        time: formatDateTime(locale, detail.scheduledAt, detail.timeZone),
                    })}
                </Text>
            ) : null}
            {detail.url !== null ? (
                <Text
                    numberOfLines={2}
                    style={{ color: theme.muted, fontFamily: fontFor(400, locale), fontSize: 12 }}>
                    {t('assistant_approval_url')}: {detail.url}
                </Text>
            ) : null}
            {detail.summaryLines.map((line, index) => (
                <Text
                    key={`${index}-${line}`}
                    style={{
                        color: theme.muted,
                        fontFamily: fontFor(400, locale),
                        fontSize: 12,
                        ...contentTextStyle(line),
                    }}>
                    {line}
                </Text>
            ))}
            {detail.exceedCadence ? (
                <Text
                    style={{
                        color: theme.attention,
                        fontFamily: fontFor(400, locale),
                        fontSize: 12,
                    }}>
                    {t('assistant_over_limit')}
                </Text>
            ) : null}
            {approval.tool === 'delete_post' && detail.publishedCopies ? (
                <Text
                    style={{ color: theme.muted, fontFamily: fontFor(400, locale), fontSize: 12 }}>
                    {t('post_delete_published_stays')}
                </Text>
            ) : null}
            {failed ? <FailureLine /> : null}
            <View style={{ flexDirection: 'row', gap: 8, paddingTop: 2 }}>
                {canApprove ? (
                    <ActionButton
                        label={t('assistant_approve')}
                        loading={deciding}
                        disabled={deciding}
                        onPress={() => onDecide('approve')}
                    />
                ) : null}
                <ActionButton
                    label={t('assistant_decline')}
                    variant="secondary"
                    loading={deciding && !canApprove}
                    disabled={deciding}
                    onPress={() => onDecide('decline')}
                />
            </View>
        </View>
    )
}

function FailureLine() {
    const { t, theme, locale } = useApp()
    return (
        <Text style={{ color: theme.danger, fontFamily: fontFor(400, locale), fontSize: 12 }}>
            {t('pub_action_failed')}
        </Text>
    )
}

function cardStyle(theme: { surface: string; border: string }) {
    return {
        backgroundColor: theme.surface,
        borderWidth: 1,
        borderColor: theme.border,
        borderRadius: RADIUS_SM,
        padding: 12,
    } as const
}
