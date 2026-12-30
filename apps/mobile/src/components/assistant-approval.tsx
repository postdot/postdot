import type { AssistantGenerationSnapshot } from '@postdot/core'
import { useState } from 'react'
import { Pressable, Text, View } from 'react-native'

import {
    fillPlaceholders,
    publicationStateKey,
    readSharedApproval,
    type SharedApprovalCard,
} from '../lib/assistant'
import { approvalActionKey } from '../lib/assistant-actions'
import { permissionScope } from '../lib/assistant-permissions'
import { formatDateTime } from '../lib/dates'
import { formatList } from '../lib/list-format'
import { useApp } from '../lib/state'
import { contentTextStyle } from '../lib/text-direction'
import { fontFor, RADIUS } from '../lib/theme'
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
    /** `remember` also stops asking for this kind of action in the project. */
    readonly onDecide: (decision: 'approve' | 'decline', remember?: boolean) => void
}) {
    const { say, t, theme, locale } = useApp()
    const [open, setOpen] = useState(false)
    const detail = readSharedApproval(approval.snapshot)
    const actionKey = approvalActionKey(approval.tool)
    const label = actionKey === null ? null : say(actionKey)
    // A picture or a video names nothing else: without its prompt there is nothing to judge.
    const generates = approval.tool === 'generate_image' || approval.tool === 'generate_video'
    const canApprove =
        detail !== null && label !== null && (!generates || detail.generation !== null)
    const remembered =
        detail?.remember == null ? null : permissionScope(detail.remember, detail.projectName, say)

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
            {detail.generation === null ? null : (
                <GenerationDetails generation={detail.generation} />
            )}
            {targets.map(target => {
                const state = publicationStateKey(target.state)
                const line = formatList(locale, [
                    target.channelName,
                    state === null ? '' : t(state),
                    target.scheduledAt === null
                        ? ''
                        : formatDateTime(locale, target.scheduledAt, detail.timeZone),
                ])
                const title = target.title ?? target.excerpt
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
                        {target.title !== null && target.excerpt !== null ? (
                            <Text
                                numberOfLines={3}
                                style={{
                                    color: theme.muted,
                                    fontFamily: fontFor(400, locale),
                                    fontSize: 12,
                                    ...contentTextStyle(target.excerpt),
                                }}>
                                {target.excerpt}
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
            {canApprove && remembered !== null ? (
                <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`${say('assistant_approve_always_button')} ${remembered}`}
                    disabled={deciding}
                    onPress={() => onDecide('approve', true)}
                    style={({ pressed }) => ({
                        minHeight: 48,
                        alignItems: 'center',
                        justifyContent: 'center',
                        paddingHorizontal: 12,
                        paddingVertical: 8,
                        marginTop: 2,
                        borderRadius: RADIUS,
                        backgroundColor: theme.recessed,
                        opacity: pressed || deciding ? 0.6 : 1,
                    })}>
                    <Text
                        style={{
                            color: theme.ink,
                            textAlign: 'center',
                            fontFamily: fontFor(500, locale),
                            fontSize: 15,
                        }}>
                        {say('assistant_approve_always_button')}
                    </Text>
                    <Text
                        style={{
                            color: theme.muted,
                            textAlign: 'center',
                            fontFamily: fontFor(400, locale),
                            fontSize: 13,
                        }}>
                        {remembered}
                    </Text>
                </Pressable>
            ) : null}
        </View>
    )
}

/** What would be made, by which model and for how much, as far as anybody knows. */
function GenerationDetails({
    generation: { prompt, model, video, estimatedCost },
}: {
    readonly generation: AssistantGenerationSnapshot
}) {
    const { say, theme, locale } = useApp()
    const unit = (value: number, options: Intl.NumberFormatOptions) =>
        new Intl.NumberFormat(locale, options).format(value)
    const facts = [
        ...(video === undefined
            ? []
            : [
                  formatList(locale, [
                      unit(video.seconds, { style: 'unit', unit: 'second' }),
                      video.aspectRatio,
                  ]),
              ]),
        ...(model === null ? [] : [`${say('assistant_settings_model')}: ${model}`]),
        estimatedCost === undefined
            ? say('assistant_generation_cost_unknown')
            : say('assistant_generation_cost_label', {
                  cost: unit(estimatedCost, { style: 'currency', currency: 'USD' }),
              }),
    ]
    return (
        <View style={{ gap: 4 }}>
            <Text
                style={{
                    color: theme.ink,
                    fontFamily: fontFor(400, locale),
                    fontSize: 14,
                    ...contentTextStyle(prompt),
                }}>
                {prompt}
            </Text>
            {facts.map(fact => (
                <Text
                    key={fact}
                    style={{ color: theme.muted, fontFamily: fontFor(400, locale), fontSize: 12 }}>
                    {fact}
                </Text>
            ))}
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

function cardStyle(theme: { surface: string }) {
    return {
        backgroundColor: theme.surface,
        borderRadius: RADIUS,
        padding: 12,
    } as const
}
