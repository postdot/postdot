import {
    assistantMemoryStatementMaxLength,
    assistantMemoryUrlHosts,
    isAssistantMemorySnapshot,
    isProjectGuidelineSnapshot,
    projectGuidelineMaxLength,
    type AssistantMemoryDecision,
    type AssistantMemorySnapshot,
    type ProjectGuidelineSnapshot,
} from '@postdot/core'
import type { PanelState } from '@postdot/core/assistant-conversation'
import { useState } from 'react'
import { Pressable, Text, TextInput, View } from 'react-native'

import { memoryScope, memoryTopics } from '../../lib/assistant-memory'
import { formatDay } from '../../lib/dates'
import { formatList } from '../../lib/list-format'
import { useApp } from '../../lib/state'
import { contentTextStyle } from '../../lib/text-direction'
import { fontFor, RADIUS } from '../../lib/theme'
import { SolarIcon } from '../Icon'
import { ActionButton } from '../primitives/ActionButton'
import { SegmentedControl } from '../primitives/SegmentedControl'
import { Gesture } from './Gesture'

type Snapshot = AssistantMemorySnapshot | ProjectGuidelineSnapshot

/** The memory a waiting call would keep or erase, or null when it asks for something else. */
export const memorySnapshot = ({ snapshot }: PanelState['approvals'][number]): Snapshot | null =>
    isAssistantMemorySnapshot(snapshot) || isProjectGuidelineSnapshot(snapshot) ? snapshot : null

/**
 * A preference the assistant would keep: it can be reworded, kept for one project or for all, and
 * nothing is stored before the person says so.
 */
export function MemoryApproval({
    snapshot,
    deciding,
    failed,
    onDecide,
}: {
    readonly snapshot: Snapshot
    readonly deciding: boolean
    readonly failed: boolean
    readonly onDecide: (allow: boolean, edits?: AssistantMemoryDecision) => void
}) {
    const { say, t, theme, locale } = useApp()
    const memory = isAssistantMemorySnapshot(snapshot) ? snapshot : null
    const guideline = isProjectGuidelineSnapshot(snapshot) ? snapshot : null
    const [statement, setStatement] = useState(snapshot.statement ?? '')
    const [scope, setScope] = useState(memory?.scope ?? 'project')
    const [remove, setRemove] = useState<readonly string[]>([])
    const forgetting = memory?.action === 'forget'
    const sameScope = memory === null || scope === memory.scope
    const review = guideline ?? (sameScope ? memory : memory?.alternate)
    const full = memory === null ? undefined : sameScope ? memory : memory.alternate
    const words = (text: string, muted = false, struck = false) => (
        <Text
            style={{
                color: muted ? theme.muted : theme.ink,
                fontFamily: fontFor(400, locale),
                fontSize: 14,
                lineHeight: 20,
                ...(struck ? { textDecorationLine: 'line-through' as const } : {}),
                ...contentTextStyle(text),
            }}>
            {text}
        </Text>
    )
    const title = forgetting
        ? say('memory_card_forget_title')
        : guideline !== null
          ? say('guideline_card_title', { project: guideline.project.name })
          : memory?.optIn === 'installation'
            ? say('memory_card_opt_in_installation')
            : memory?.optIn === 'person'
              ? say('memory_card_opt_in')
              : say('memory_card_title')
    const hosts = assistantMemoryUrlHosts(statement)
    const about = formatList(locale, [
        snapshot.topic === undefined ? '' : say(memoryTopics[snapshot.topic]),
        ...(sameScope ? (snapshot.channels ?? []).map(({ name }) => name) : []),
        memory?.expiresAt == null
            ? ''
            : say('memory_until', { date: formatDay(locale, memory.expiresAt - 1, 'UTC') }),
    ])

    function keep() {
        const typed = statement.trim()
        onDecide(true, {
            ...(typed === snapshot.statement ? {} : { statement: typed }),
            ...(memory === null || scope === memory.scope ? {} : { scope }),
            ...(remove.length === 0 ? {} : { remove }),
        })
    }

    return (
        <View
            style={{
                gap: 10,
                padding: 14,
                borderRadius: RADIUS,
                backgroundColor: theme.surface,
            }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 38 }}>
                <Gesture gesture="waiting" on={theme.surface} />
                <Text
                    accessibilityRole="header"
                    style={{
                        flex: 1,
                        color: theme.ink,
                        fontFamily: fontFor(600, locale),
                        fontSize: 15,
                    }}>
                    {title}
                </Text>
            </View>
            {memory?.optIn === undefined
                ? null
                : words(say('memory_card_opt_in_explanation'), true)}
            {forgetting ? (
                (memory?.forget ?? []).map(entry => (
                    <View key={entry.id}>
                        {words(entry.statement)}
                        {words(
                            formatList(locale, [
                                say(memoryTopics[entry.topic]),
                                memoryScope(say, entry.projectName),
                            ]),
                            true
                        )}
                    </View>
                ))
            ) : (
                <>
                    <TextInput
                        multiline
                        accessibilityLabel={
                            guideline === null
                                ? say('memory_statement_label')
                                : say('guideline_statement')
                        }
                        value={statement}
                        editable={!deciding}
                        maxLength={
                            guideline === null
                                ? assistantMemoryStatementMaxLength
                                : projectGuidelineMaxLength
                        }
                        onChangeText={setStatement}
                        style={{
                            minHeight: 64,
                            padding: 12,
                            borderRadius: RADIUS,
                            backgroundColor: theme.recessed,
                            color: theme.ink,
                            fontFamily: fontFor(400, locale),
                            fontSize: 15,
                            lineHeight: 21,
                            textAlignVertical: 'top',
                            ...contentTextStyle(statement),
                        }}
                    />
                    {about === '' ? null : words(about, true)}
                    {memory === null ? null : memory.project === null ? (
                        words(`${say('memory_scope_label')}: ${say('memory_scope_all')}`, true)
                    ) : (
                        <SegmentedControl
                            label={say('memory_scope_label')}
                            value={scope}
                            options={[
                                { value: 'all_projects', label: memoryScope(say, null) },
                                {
                                    value: 'project',
                                    label: memoryScope(say, memory.project.name),
                                },
                            ]}
                            onChange={next => {
                                setScope(next)
                                setRemove([])
                            }}
                        />
                    )}
                    {snapshot.basis
                        ? words(say('memory_basis', { text: snapshot.basis }), true)
                        : null}
                    {hosts.length === 0
                        ? null
                        : words(
                              say('memory_card_links', { hosts: formatList(locale, hosts) }),
                              true
                          )}
                    {(review?.replaces.length ?? 0) === 0 ? null : (
                        <View>
                            {words(say('memory_card_replaces'), true)}
                            {review?.replaces.map(entry => (
                                <View key={entry.id}>{words(entry.statement, false, true)}</View>
                            ))}
                        </View>
                    )}
                    {full?.full ? (
                        <View style={{ gap: 4 }}>
                            {words(say('memory_card_full'), true)}
                            {(full.scopeEntries ?? []).map(({ id, statement: kept }) => {
                                const gone = remove.includes(id)
                                return (
                                    <Pressable
                                        key={id}
                                        accessibilityRole="checkbox"
                                        accessibilityState={{ checked: gone }}
                                        onPress={() =>
                                            setRemove(now =>
                                                gone
                                                    ? now.filter(item => item !== id)
                                                    : [...now, id]
                                            )
                                        }
                                        style={{
                                            flexDirection: 'row',
                                            alignItems: 'center',
                                            gap: 10,
                                            minHeight: 44,
                                        }}>
                                        <SolarIcon
                                            name={gone ? 'trash' : 'bookmark'}
                                            color={gone ? theme.danger : theme.muted}
                                            size={18}
                                        />
                                        <View style={{ flex: 1 }}>{words(kept, false, gone)}</View>
                                    </Pressable>
                                )
                            })}
                        </View>
                    ) : null}
                </>
            )}
            {failed ? (
                <Text
                    accessibilityLiveRegion="polite"
                    style={{ color: theme.danger, fontFamily: fontFor(400, locale), fontSize: 13 }}>
                    {t('pub_action_failed')}
                </Text>
            ) : null}
            <View style={{ flexDirection: 'row', gap: 8 }}>
                <ActionButton
                    style={{ flex: 1 }}
                    variant={forgetting ? 'destructive' : 'primary'}
                    label={forgetting ? say('common_delete') : say('memory_card_save')}
                    loading={deciding}
                    disabled={!forgetting && statement.trim() === ''}
                    onPress={() => (forgetting ? onDecide(true) : keep())}
                />
                <ActionButton
                    style={{ flex: 1 }}
                    variant="secondary"
                    label={say('memory_card_not_now')}
                    disabled={deciding}
                    onPress={() => onDecide(false)}
                />
            </View>
        </View>
    )
}
