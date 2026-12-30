import type { BotChoice, BotProposal as Proposal } from '@postdot/core/bots'
import { useRouter } from 'expo-router'
import { useState } from 'react'
import { Text, View } from 'react-native'

import { levelWords } from '../../lib/assistant-permissions'
import { newBotLabel } from '../../lib/bots'
import { formatList } from '../../lib/list-format'
import { useApp } from '../../lib/state'
import { contentTextStyle } from '../../lib/text-direction'
import { fontFor, RADIUS } from '../../lib/theme'
import { ActionButton } from '../primitives/ActionButton'
import { BotFace, DrawnFace } from './BotFace'
import {
    FacePicker,
    Heading,
    IdentityFields,
    LevelPicker,
    ProjectPicker,
    Quiet,
} from './BotPickers'
import { useBots } from './use-bots'

/** Buttons side by side while they fit, and on another line when a language is long. */
export const actionRow = { flexDirection: 'row', flexWrap: 'wrap', gap: 8 } as const
export const actionKey = { flexGrow: 1 } as const

/**
 * A bot somebody proposes: who it would be, what for, where, and what it may do alone. It is read
 * first; everything can be changed in place, within what its author may give.
 */
export function BotProposal({
    proposal,
    pending,
    onCreate,
    onRefuse,
}: {
    readonly proposal: Proposal
    readonly pending: boolean
    readonly onCreate: (choice: BotChoice) => void
    readonly onRefuse: () => void
}) {
    const { say, theme, locale } = useApp()
    const [bot, setBot] = useState<BotChoice>(() => ({
        name: proposal.name,
        face: proposal.face,
        purpose: proposal.purpose,
        projects: proposal.projects,
        level: proposal.level,
    }))
    const [editing, setEditing] = useState(false)
    const change = (next: Partial<BotChoice>) => setBot(current => ({ ...current, ...next }))
    const name = bot.name.trim()
    const projects =
        bot.projects === 'all'
            ? say('dot_projects_all_label')
            : formatList(
                  locale,
                  proposal.within.projects
                      .filter(project => bot.projects.includes(project.id))
                      .map(project => project.name)
              )
    const quiet = {
        color: theme.muted,
        fontFamily: fontFor(400, locale),
        fontSize: 13,
        lineHeight: 19,
    }
    return (
        <View
            style={{
                gap: 14,
                padding: 14,
                borderRadius: RADIUS,
                borderCurve: 'continuous',
                backgroundColor: theme.surface,
            }}>
            <Quiet>{newBotLabel(say)}</Quiet>
            {editing ? (
                <View
                    style={{
                        gap: 18,
                        padding: 12,
                        borderRadius: RADIUS,
                        backgroundColor: theme.background,
                    }}>
                    <FacePicker face={bot.face} onFace={face => change({ face })} />
                    <IdentityFields
                        name={bot.name}
                        purpose={bot.purpose}
                        onName={value => change({ name: value })}
                        onPurpose={purpose => change({ purpose })}
                    />
                    <View style={{ gap: 8 }}>
                        <Heading>{say('nav_projects')}</Heading>
                        <ProjectPicker
                            value={bot.projects}
                            among={proposal.within.projects}
                            all={proposal.within.all}
                            onChange={next => change({ projects: next })}
                        />
                    </View>
                    <View style={{ gap: 8 }}>
                        <Heading>{say('dot_alone_label')}</Heading>
                        <LevelPicker
                            label={say('dot_alone_label')}
                            level={bot.level}
                            most={proposal.within.level}
                            onChange={level => level !== 'alone' && change({ level })}
                        />
                    </View>
                </View>
            ) : (
                <View style={{ flexDirection: 'row', gap: 14 }}>
                    <DrawnFace face={bot.face} size={52} />
                    <View style={{ flex: 1, gap: 2 }}>
                        <Text
                            style={{
                                color: theme.ink,
                                fontFamily: fontFor(600, locale),
                                fontSize: 17,
                                lineHeight: 24,
                                ...contentTextStyle(name),
                            }}>
                            {name}
                        </Text>
                        {bot.purpose === '' ? null : (
                            <Text
                                style={{
                                    color: theme.ink,
                                    fontFamily: fontFor(400, locale),
                                    fontSize: 15,
                                    lineHeight: 22,
                                    ...contentTextStyle(bot.purpose),
                                }}>
                                {bot.purpose}
                            </Text>
                        )}
                        <Text style={{ ...quiet, marginTop: 4, ...contentTextStyle(projects) }}>
                            {projects}
                        </Text>
                        <Text style={quiet}>{say(levelWords[bot.level].hint)}</Text>
                    </View>
                </View>
            )}
            <View style={actionRow}>
                <ActionButton
                    label={say('dot_create_button', { name })}
                    disabled={pending || name === ''}
                    style={actionKey}
                    onPress={() => onCreate({ ...bot, name })}
                />
                {editing ? null : (
                    <ActionButton
                        variant="secondary"
                        label={say('common_edit')}
                        disabled={pending}
                        style={actionKey}
                        onPress={() => setEditing(true)}
                    />
                )}
                <ActionButton
                    variant="secondary"
                    label={say('assistant_decline')}
                    disabled={pending}
                    style={actionKey}
                    onPress={onRefuse}
                />
            </View>
        </View>
    )
}

/** A bot that was just created here, and the way to it. */
export function BotReady({
    id,
    fallback,
}: {
    readonly id: string
    /** As it was on its card: it may have changed since. */
    readonly fallback: { readonly name: string; readonly face: string }
}) {
    const { say, theme, locale } = useApp()
    const router = useRouter()
    const { name, face } = useBots().data?.dots.find(bot => bot.id === id) ?? fallback
    return (
        <View
            style={{
                gap: 12,
                padding: 14,
                borderRadius: RADIUS,
                borderCurve: 'continuous',
                backgroundColor: theme.surface,
            }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                <BotFace bot={{ id, face }} size={34} />
                <Text
                    style={{
                        flex: 1,
                        color: theme.ink,
                        fontFamily: fontFor(400, locale),
                        fontSize: 15,
                        lineHeight: 22,
                    }}>
                    {say('dot_ready_label', { name })}
                </Text>
            </View>
            <ActionButton
                variant="secondary"
                label={say('dot_open_button', { name })}
                onPress={() => router.push({ pathname: '/bots/[botId]', params: { botId: id } })}
            />
        </View>
    )
}
