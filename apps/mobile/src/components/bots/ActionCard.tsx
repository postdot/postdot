import {
    versionsOf,
    type Dot,
    type DotCard,
    type DotCardAnswer,
    type DotCardReason,
    type DotCardTarget,
} from '@postdot/core/bot-conversation'
import { useState } from 'react'
import { Pressable, Text, View } from 'react-native'

import { channelImageSource, isAuthenticationError, MobileApiError } from '../../lib/api'
import { askName } from '../../lib/ask'
import { actionName } from '../../lib/assistant-actions'
import { permissionScope } from '../../lib/assistant-permissions'
import { botLimitMessage, cardButtons, cardTitle } from '../../lib/bots'
import { formatScheduledDateTime } from '../../lib/dates'
import { formatList } from '../../lib/list-format'
import { useApp } from '../../lib/state'
import { contentTextStyle } from '../../lib/text-direction'
import { fontFor, RADIUS } from '../../lib/theme'
import { ChannelAvatar } from '../brand/ChannelAvatar'
import { ProviderLogo } from '../brand/ProviderLogo'
import { SolarIcon } from '../Icon'
import { ActionButton } from '../primitives/ActionButton'
import { Menu } from '../primitives/Menu'
import { Quiet } from './BotPickers'
import { actionKey, actionRow, BotProposal, BotReady } from './BotProposal'
import { LibraryPictures } from './LibraryPictures'
import { useBots } from './use-bots'

function ChannelLine({
    target,
    when,
}: {
    readonly target: DotCardTarget
    readonly when: string | null
}) {
    const { theme, locale, connection } = useApp()
    const words = {
        color: theme.muted,
        fontFamily: fontFor(400, locale),
        fontSize: 13,
        lineHeight: 19,
    }
    return (
        <View
            style={{
                flexDirection: 'row',
                flexWrap: 'wrap',
                alignItems: 'center',
                columnGap: 8,
                rowGap: 2,
            }}>
            {target.channelImageUrl != null && connection !== null ? (
                <ChannelAvatar
                    name={target.channelName}
                    size={20}
                    imageSource={channelImageSource(
                        target.channelImageUrl,
                        connection.serverUrl,
                        connection.credentials
                    )}
                    backgroundColor={theme.recessed}
                    foregroundColor={theme.ink}
                />
            ) : target.channelProfileId === undefined ? null : (
                <ProviderLogo profileId={target.channelProfileId} size={16} color={theme.ink} />
            )}
            <Text
                numberOfLines={1}
                style={{ ...words, flexShrink: 1, ...contentTextStyle(target.channelName) }}>
                {target.channelName}
            </Text>
            {/* The name stays beside its logo, whichever way it is written. */}
            <View style={{ flexGrow: 1 }} />
            {when === null ? null : <Text style={words}>{when}</Text>}
        </View>
    )
}

/** What the card is about when it is not a post as its channels receive it. */
function otherDetails({ tool, snapshot }: DotCard) {
    return {
        title:
            snapshot.post?.title ??
            snapshot.draftTitle ??
            snapshot.sourceOurs?.name ??
            (snapshot.targets[0]?.channelName === '' ? snapshot.targets[0].title : null) ??
            null,
        lines: [
            snapshot.browserSubmit?.summary,
            snapshot.browserSubmit?.targetLabel,
            snapshot.draftExcerpt,
            snapshot.generation?.prompt,
            ...(tool === 'edit_draft' ? [] : (snapshot.summaryLines ?? [])),
            snapshot.url,
        ].filter((line): line is string => typeof line === 'string' && line !== ''),
    }
}

/**
 * Something the bot wants to do, with the real content of each channel. It waits as long as
 * needed; once answered, it says what came of it and goes quiet.
 */
export function ActionCard({
    card,
    bot,
    projectName,
    onAnswer,
    onTakeBack,
    onOurs,
    onSeePage,
}: {
    readonly card: DotCard
    readonly bot: Dot
    /** Named when the bot takes care of several projects. */
    readonly projectName: string | null
    readonly onAnswer: (answer: DotCardAnswer) => Promise<void>
    /** Puts back the draft that left with the refusal, and opens it. */
    readonly onTakeBack: () => Promise<void>
    /** Says that everything in a source is theirs. */
    readonly onOurs: (sourceId: string) => Promise<void>
    /** Shows the page a card is about, in the browser of the bot. */
    readonly onSeePage: (() => void) | undefined
}) {
    const { say, t, theme, locale, openPublication, expireSession } = useApp()
    const most = useBots().data?.most
    const [pending, setPending] = useState(false)
    const [problem, setProblem] = useState<string | null>(null)
    const { snapshot, state } = card
    const waits = state === 'waiting'

    async function send(work: () => Promise<void>) {
        if (pending) return
        setPending(true)
        setProblem(null)
        try {
            await work()
        } catch (caught) {
            if (isAuthenticationError(caught)) void expireSession()
            else
                setProblem(
                    caught instanceof MobileApiError && caught.code === 'dot_limit'
                        ? botLimitMessage(say, most)
                        : say('dot_save_failed_label')
                )
        } finally {
            setPending(false)
        }
    }
    const answer = (value: DotCardAnswer) => void send(() => onAnswer(value))
    const failure =
        problem === null ? null : (
            <Text
                accessibilityRole="alert"
                accessibilityLiveRegion="polite"
                style={{
                    color: theme.danger,
                    fontFamily: fontFor(400, locale),
                    fontSize: 14,
                    lineHeight: 20,
                }}>
                {problem}
            </Text>
        )

    if (state === 'withdrawn') {
        // Its post was deleted meanwhile: there is nothing left to decide.
        const draftGone =
            card.texts.length === 0 &&
            snapshot.targets.some(({ id, channelName }) => id !== 'new' && channelName !== '')
        return (
            <Quiet>
                {draftGone ? say('dot_card_draft_gone_message') : say('dot_card_withdrawn_message')}
            </Quiet>
        )
    }
    if (snapshot.bot !== undefined && state !== 'refused')
        return (
            <View style={{ gap: 10 }}>
                {state === 'done' && card.answer !== null ? (
                    <BotReady id={card.answer} fallback={snapshot.bot} />
                ) : (
                    <BotProposal
                        proposal={snapshot.bot}
                        pending={pending || !waits}
                        onCreate={choice => answer({ allow: true, bot: choice })}
                        onRefuse={() => answer({ allow: false })}
                    />
                )}
                {failure}
            </View>
        )

    const versions = versionsOf(card)
    const { timeZone } = snapshot.project
    const planned = snapshot.scheduledAt ?? null
    const past = waits && planned !== null && planned < Date.now()
    const whenOf = (target: DotCardTarget) => {
        const at = planned ?? target.scheduledAt ?? null
        return at === null ? null : formatScheduledDateTime(locale, at, timeZone)
    }
    const heading = [
        cardTitle(card, locale, say, tool => actionName(tool, say)),
        projectName,
    ].filter(part => part !== null)
    const accept = cardButtons[card.tool]?.(say) ?? say('assistant_approve')
    const always =
        card.remember === null || past
            ? null
            : permissionScope(card.remember, snapshot.project.name, say)
    const [first] = snapshot.targets
    const editable = waits && versions.length > 0 && card.tool !== 'edit_draft' ? first : undefined
    const other = otherDetails(card)
    const came = {
        done:
            card.tool === 'schedule_publications'
                ? say('publication_state_queued')
                : say('common_done'),
        refused: say('dot_card_refused_label'),
        failed: say('dot_card_changed_message', { name: bot.name }),
        running: say('dot_card_running_label'),
        waiting: null,
    }[state]

    const box = {
        gap: 10,
        padding: 14,
        borderRadius: RADIUS,
        borderCurve: 'continuous',
        backgroundColor: theme.surface,
    } as const
    const words = (text: string, weight: 400 | 500 = 400) => (
        <Text
            selectable
            key={text}
            style={{
                color: theme.ink,
                fontFamily: fontFor(weight, locale),
                fontSize: 15,
                lineHeight: 23,
                ...contentTextStyle(text),
            }}>
            {text}
        </Text>
    )
    return (
        <View style={{ gap: 10 }}>
            {heading.length === 0 ? null : <Quiet>{formatList(locale, heading)}</Quiet>}
            {versions.length === 0 ? (
                <View style={box}>
                    {other.title === null || other.title === '' ? null : words(other.title, 500)}
                    {other.lines.map(line => words(line))}
                    {card.tool === 'create_project'
                        ? words(say('dot_card_project_access_message', { name: bot.name }))
                        : null}
                    {snapshot.targets.map(target => (
                        <ChannelLine key={target.id} target={target} when={whenOf(target)} />
                    ))}
                </View>
            ) : (
                versions.map(([key, { shown, targets }]) => (
                    <View key={key} style={box}>
                        {[shown.text, ...shown.thread].map(text => words(text))}
                        <LibraryPictures projectId={card.projectId} ids={shown.media} />
                        <View style={{ gap: 6 }}>
                            {targets.map(target => (
                                <ChannelLine
                                    key={target.id}
                                    target={target}
                                    when={whenOf(target)}
                                />
                            ))}
                        </View>
                    </View>
                ))
            )}
            {snapshot.exceedCadence === true && waits ? (
                <Quiet>{say('assistant_over_limit')}</Quiet>
            ) : null}
            {came === null ? null : (
                <Text
                    accessibilityLiveRegion="polite"
                    style={{
                        paddingHorizontal: 4,
                        color: state === 'done' ? theme.published : theme.muted,
                        fontFamily: fontFor(state === 'done' ? 500 : 400, locale),
                        fontSize: 13,
                        lineHeight: 18,
                    }}>
                    {came}
                </Text>
            )}
            {waits ? (
                <Quiet>
                    {past
                        ? say('dot_card_past_message')
                        : card.tool === 'schedule_publications'
                          ? say('dot_card_unplanned_label')
                          : say('dot_card_undone_label')}
                </Quiet>
            ) : null}
            {card.kept ? (
                <>
                    <Quiet>{say('dot_card_gone_note')}</Quiet>
                    <ActionButton
                        variant="secondary"
                        style={{ alignSelf: 'flex-start' }}
                        label={say('dot_card_back_button')}
                        disabled={pending}
                        onPress={() => void send(onTakeBack)}
                    />
                </>
            ) : null}
            {waits ? (
                <View style={actionRow}>
                    <ActionButton
                        label={past ? say('dot_card_new_time_button') : accept}
                        disabled={pending}
                        style={actionKey}
                        onPress={() =>
                            answer(
                                past
                                    ? {
                                          allow: false,
                                          reason: say('dot_card_new_time_text_label'),
                                      }
                                    : { allow: true, seen: card.seen }
                            )
                        }
                    />
                    {snapshot.browserSubmit !== undefined && onSeePage !== undefined ? (
                        <ActionButton
                            variant="secondary"
                            label={say('dot_page_show_button')}
                            style={actionKey}
                            onPress={onSeePage}
                        />
                    ) : null}
                    {editable === undefined ? null : (
                        <ActionButton
                            variant="secondary"
                            label={say('common_edit')}
                            style={actionKey}
                            onPress={() => openPublication(card.projectId, editable.id)}
                        />
                    )}
                    <ActionButton
                        variant="secondary"
                        label={say('assistant_decline')}
                        disabled={pending}
                        style={actionKey}
                        onPress={() =>
                            askName(
                                {
                                    title: say('dot_card_reason_label'),
                                    value: '',
                                    maxLength: 1_000,
                                    allowEmpty: true,
                                    yes: say('assistant_decline'),
                                    no: t('common_cancel'),
                                },
                                reason =>
                                    answer({ allow: false, ...(reason === '' ? {} : { reason }) })
                            )
                        }
                    />
                    {always === null ? null : (
                        <Menu
                            label={say('dot_card_more_label')}
                            disabled={pending}
                            groups={[
                                [
                                    { id: 'scope', label: always, heading: true },
                                    {
                                        id: 'always',
                                        icon: 'check',
                                        label: say('assistant_approve_always_button'),
                                        onPress: () =>
                                            answer({
                                                allow: true,
                                                remember: true,
                                                seen: card.seen,
                                            }),
                                    },
                                ],
                            ]}
                            style={{
                                width: 44,
                                height: 44,
                                alignItems: 'center',
                                justifyContent: 'center',
                            }}>
                            <SolarIcon name="dots" color={theme.muted} size={22} />
                        </Menu>
                    )}
                </View>
            ) : null}
            {failure}
            {waits
                ? (card.because ?? []).map(reason => (
                      <Reason
                          key={`${reason.sourceId}:${reason.issues}`}
                          reason={reason}
                          name={bot.name}
                          pending={pending}
                          onOurs={sourceId => void send(() => onOurs(sourceId))}
                      />
                  ))
                : null}
        </View>
    )
}

/** Why somebody who may act alone still asks, and what the person can do about it. */
function Reason({
    reason,
    name,
    pending,
    onOurs,
}: {
    readonly reason: DotCardReason
    readonly name: string
    readonly pending: boolean
    readonly onOurs: (sourceId: string) => void
}) {
    const { say, theme, locale, rtl } = useApp()
    const { sourceId } = reason
    const words = { name, source: reason.name }
    return (
        <View style={{ paddingHorizontal: 4 }}>
            <Text
                accessibilityLiveRegion="polite"
                style={{
                    // It begins with a name, which may be written the other way.
                    writingDirection: rtl ? 'rtl' : 'ltr',
                    color: theme.muted,
                    fontFamily: fontFor(400, locale),
                    fontSize: 14,
                    lineHeight: 20,
                }}>
                {sourceId === null
                    ? say('source_card_elsewhere_message', { name })
                    : reason.issues
                      ? say('source_card_issues_message', words)
                      : reason.ours
                        ? say('source_card_ours_message', words)
                        : say('source_card_message', words)}
            </Text>
            {sourceId === null || !reason.canSay || reason.ours ? null : (
                <Pressable
                    accessibilityRole="button"
                    disabled={pending}
                    hitSlop={{ top: 4, bottom: 4, left: 8, right: 8 }}
                    onPress={() => onOurs(sourceId)}
                    style={({ pressed }) => ({
                        alignSelf: 'flex-start',
                        justifyContent: 'center',
                        minHeight: 40,
                        opacity: pressed || pending ? 0.6 : 1,
                    })}>
                    <Text
                        style={{
                            color: theme.accent,
                            fontFamily: fontFor(500, locale),
                            fontSize: 15,
                            lineHeight: 21,
                        }}>
                        {say('source_ours_label')}
                    </Text>
                </Pressable>
            )}
        </View>
    )
}
