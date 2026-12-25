import type {
    ComposerAssistProposal,
    ComposerAssistRequest,
    ComposerAssistTone,
    ComposerAssistWarning,
} from '@postdot/core'
import { useCallback, useEffect, useRef, useState } from 'react'
import { ActivityIndicator, Text, TextInput, View } from 'react-native'

import { isAuthenticationError } from '../../lib/api'
import { languageOptions } from '../../lib/pickers'
import { queryKeys } from '../../lib/query-cache'
import { useApp } from '../../lib/state'
import { studioKey } from '../../lib/studio-messages'
import { contentTextStyle } from '../../lib/text-direction'
import { fontFor, RADIUS_SM } from '../../lib/theme'
import { useCachedQuery } from '../../lib/use-query'
import { askForWording, helpFailure, writingHelpOffered } from '../../lib/writing-help'
import { ActionButton } from '../primitives/ActionButton'
import { BottomSheet } from '../primitives/BottomSheet'
import { SettingsRow } from '../primitives/SettingsRow'
import { ErrorBanner } from '../ui'

/** Whether the assistant is there to help write, for this person on this installation. */
export function useWritingHelp(): boolean {
    const { connection } = useApp()
    const load = useCallback(
        async () => connection !== null && (await writingHelpOffered(connection)),
        [connection]
    )
    return useCachedQuery(connection === null ? null : queryKeys.writingHelp(), load).data === true
}

type Ask = Pick<ComposerAssistRequest, 'action' | 'tone' | 'targetLanguage' | 'instruction'>

/** The text to work on, and where it belongs. */
export type WritingSubject = Pick<
    ComposerAssistRequest,
    'scope' | 'text' | 'selection' | 'channels'
>

/** Asks for another wording of the text, and shows it before anything changes. */
export function WritingHelpSheet({
    visible,
    subject,
    canAdapt,
    onClose,
    onAccept,
    onAcceptVersions,
    onContinue,
}: {
    readonly visible: boolean
    readonly subject: WritingSubject
    /** Several channels follow one text: each can get a version of its own. */
    readonly canAdapt: boolean
    readonly onClose: () => void
    readonly onAccept: (wording: string) => void
    readonly onAcceptVersions: (versions: Readonly<Record<string, string>>) => void
    /** Goes on with the assistant, taking along the suggestion on screen. */
    readonly onContinue?: (suggestion?: string) => void
}) {
    const { say, t, theme, locale, connection, projectId, expireSession } = useApp()
    const [page, setPage] = useState<'main' | 'tone' | 'translate'>('main')
    const [asked, setAsked] = useState<Ask | null>(null)
    const [proposal, setProposal] = useState<ComposerAssistProposal | null>(null)
    const [error, setError] = useState<string | null>(null)
    const [instruction, setInstruction] = useState('')
    // An answer to a question the person left is dropped.
    const question = useRef(0)

    useEffect(() => {
        if (!visible) return
        question.current += 1
        setPage('main')
        setAsked(null)
        setProposal(null)
        setError(null)
        setInstruction('')
    }, [visible])

    async function ask(next: Ask) {
        if (connection === null || projectId === null) return
        const mine = ++question.current
        setAsked(next)
        setProposal(null)
        setError(null)
        try {
            const answer = await askForWording(connection, {
                ...next,
                ...subject,
                projectId,
                field: 'body',
            })
            if (mine === question.current) setProposal(answer)
        } catch (caught) {
            if (mine !== question.current) return
            if (isAuthenticationError(caught)) void expireSession()
            else setError(say(helpFailure(caught, studioKey('composer_assist_failed'))))
        }
    }

    const tones: readonly (readonly [ComposerAssistTone, string])[] = [
        ['professional', say('composer_assist_tone_professional_label')],
        ['casual', say('composer_assist_tone_casual_label')],
        ['enthusiastic', say('composer_assist_tone_enthusiastic_label')],
        ['serious', say('composer_assist_tone_serious_label')],
    ]

    function warning({ code, channelName, from, to }: ComposerAssistWarning): string {
        if (code === 'over-limit')
            return say('composer_assist_warning_over_limit', { channel: channelName ?? '' })
        if (code === 'mentions-changed') return say('composer_assist_warning_mentions')
        if (from !== undefined && to !== undefined)
            return say('composer_assist_warning_link_changed', { from, to })
        if (from !== undefined) return say('composer_assist_warning_link_removed', { from })
        if (to !== undefined) return say('composer_assist_warning_link_added', { to })
        return say('composer_assist_warning_links')
    }

    const wording = (text: string, warnings: readonly ComposerAssistWarning[]) => (
        <View style={{ gap: 8 }}>
            <Text
                selectable
                style={{
                    padding: 14,
                    borderRadius: RADIUS_SM,
                    overflow: 'hidden',
                    backgroundColor: theme.recessed,
                    color: theme.ink,
                    fontFamily: fontFor(400, locale),
                    fontSize: 16,
                    lineHeight: 23,
                    ...contentTextStyle(text),
                }}>
                {text}
            </Text>
            {warnings.map((item, index) => (
                <Text
                    key={index}
                    style={{
                        color: theme.attention,
                        fontFamily: fontFor(400, locale),
                        fontSize: 13,
                        lineHeight: 18,
                    }}>
                    {warning(item)}
                </Text>
            ))}
        </View>
    )

    const menu = (
        <View>
            {page === 'main' ? (
                <>
                    <View
                        style={{
                            flexDirection: 'row',
                            alignItems: 'flex-end',
                            gap: 8,
                            paddingBottom: 8,
                        }}>
                        <TextInput
                            accessibilityLabel={say('composer_assist_custom_placeholder')}
                            value={instruction}
                            onChangeText={setInstruction}
                            placeholder={say('composer_assist_custom_placeholder')}
                            placeholderTextColor={theme.muted}
                            multiline
                            maxLength={500}
                            style={{
                                flex: 1,
                                minHeight: 48,
                                maxHeight: 120,
                                paddingHorizontal: 14,
                                paddingVertical: 12,
                                borderRadius: RADIUS_SM,
                                backgroundColor: theme.recessed,
                                color: theme.ink,
                                fontFamily: fontFor(400, locale),
                                fontSize: 15,
                                ...contentTextStyle(
                                    instruction || say('composer_assist_custom_placeholder')
                                ),
                            }}
                        />
                        <ActionButton
                            label={say('composer_assist_custom_submit')}
                            disabled={instruction.trim() === ''}
                            onPress={() =>
                                void ask({ action: 'custom', instruction: instruction.trim() })
                            }
                        />
                    </View>
                    <SettingsRow
                        label={say('composer_assist_improve_label')}
                        showChevron={false}
                        onPress={() => void ask({ action: 'improve' })}
                    />
                    <SettingsRow
                        label={say('composer_assist_fix_grammar_label')}
                        showChevron={false}
                        onPress={() => void ask({ action: 'fix-grammar' })}
                    />
                    <SettingsRow
                        label={say('composer_assist_shorten_label')}
                        showChevron={false}
                        onPress={() => void ask({ action: 'shorten' })}
                    />
                    {subject.channels === undefined ? null : (
                        <SettingsRow
                            label={say('composer_assist_fit_channel')}
                            showChevron={false}
                            onPress={() => void ask({ action: 'fit-channel' })}
                        />
                    )}
                    {canAdapt ? (
                        <SettingsRow
                            label={say('composer_assist_adapt_channel')}
                            showChevron={false}
                            onPress={() => void ask({ action: 'adapt-channel' })}
                        />
                    ) : null}
                    <SettingsRow
                        label={say('composer_assist_change_tone')}
                        onPress={() => setPage('tone')}
                    />
                    <SettingsRow
                        label={say('composer_assist_translate_label')}
                        onPress={() => setPage('translate')}
                    />
                    {onContinue === undefined ? null : (
                        <SettingsRow
                            label={say('composer_bridge_continue_in_assistant')}
                            onPress={() => onContinue()}
                        />
                    )}
                </>
            ) : page === 'tone' ? (
                tones.map(([tone, label]) => (
                    <SettingsRow
                        key={tone}
                        label={label}
                        showChevron={false}
                        onPress={() => void ask({ action: 'change-tone', tone })}
                    />
                ))
            ) : (
                languageOptions.map(option => (
                    <SettingsRow
                        key={option.value}
                        label={option.label}
                        showChevron={false}
                        onPress={() =>
                            void ask({ action: 'translate', targetLanguage: option.value })
                        }
                    />
                ))
            )}
        </View>
    )

    const title =
        asked !== null
            ? say('composer_assist_proposal_title')
            : page === 'tone'
              ? say('composer_assist_change_tone')
              : page === 'translate'
                ? say('composer_assist_translate_label')
                : say('composer_assist_spark_label')

    return (
        <BottomSheet
            visible={visible}
            onClose={onClose}
            title={title}
            onCloseRequest={() => {
                // Back goes to the choices first.
                if (asked === null && page === 'main') return false
                question.current += 1
                setAsked(null)
                setProposal(null)
                setError(null)
                setPage('main')
                return true
            }}>
            {asked === null ? (
                menu
            ) : (
                <View style={{ gap: 14 }}>
                    {proposal === null && error === null ? (
                        <View
                            accessibilityLiveRegion="polite"
                            style={{
                                flexDirection: 'row',
                                alignItems: 'center',
                                gap: 10,
                                minHeight: 72,
                            }}>
                            <ActivityIndicator color={theme.action} />
                            <Text
                                style={{
                                    color: theme.muted,
                                    fontFamily: fontFor(400, locale),
                                    fontSize: 15,
                                }}>
                                {say('composer_assist_working')}
                            </Text>
                        </View>
                    ) : null}
                    {error === null ? null : <ErrorBanner message={error} />}
                    {proposal === null
                        ? null
                        : proposal.kind === 'single'
                          ? wording(proposal.proposedText, proposal.warnings)
                          : proposal.versions.map(version => (
                                <View key={version.targetId} style={{ gap: 6 }}>
                                    <Text
                                        style={{
                                            color: theme.muted,
                                            fontFamily: fontFor(500, locale),
                                            fontSize: 13,
                                        }}>
                                        {version.channelName}
                                    </Text>
                                    {wording(version.proposedText, version.warnings)}
                                </View>
                            ))}
                    {proposal === null ? null : (
                        <ActionButton
                            label={
                                proposal.kind === 'single'
                                    ? say('composer_assist_accept')
                                    : say('composer_assist_accept_all')
                            }
                            icon="check"
                            onPress={() => {
                                if (proposal.kind === 'single') onAccept(proposal.proposedText)
                                else
                                    onAcceptVersions(
                                        Object.fromEntries(
                                            proposal.versions.map(version => [
                                                version.channelId,
                                                version.proposedText,
                                            ])
                                        )
                                    )
                                onClose()
                            }}
                        />
                    )}
                    {proposal?.kind === 'single' && onContinue !== undefined ? (
                        <ActionButton
                            label={say('composer_bridge_continue_in_assistant')}
                            icon="bot"
                            variant="secondary"
                            onPress={() => onContinue(proposal.proposedText)}
                        />
                    ) : null}
                    {proposal === null && error === null ? null : (
                        <ActionButton
                            label={say('composer_assist_try_again')}
                            icon="restart"
                            variant="ghost"
                            onPress={() => void ask(asked)}
                        />
                    )}
                    {proposal === null && error === null ? (
                        <ActionButton
                            label={t('common_cancel')}
                            variant="ghost"
                            onPress={() => {
                                question.current += 1
                                setAsked(null)
                            }}
                        />
                    ) : null}
                </View>
            )}
        </BottomSheet>
    )
}
