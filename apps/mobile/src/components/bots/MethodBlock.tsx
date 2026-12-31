import type { BlockPlace, ProjectMethod } from '@postdot/core'
import { useRouter } from 'expo-router'
import { useState } from 'react'
import { Pressable, Text, View } from 'react-native'

import {
    answerMethod,
    methodOrigin,
    methodProblem,
    readMethod,
    removeMethod,
    restoreMethod,
    type MethodWords,
} from '../../lib/methods'
import { queryKeys } from '../../lib/query-cache'
import { useApp } from '../../lib/state'
import { studioKey } from '../../lib/studio-messages'
import { fontFor } from '../../lib/theme'
import {
    MethodEditor,
    MethodLines,
    MethodPair,
    MethodPortraitCard,
    Sheet,
    Words,
} from '../methods/MethodParts'
import { ActionButton } from '../primitives/ActionButton'
import { Quiet } from './BotPickers'
import { actionKey, actionRow } from './BotProposal'
import { PostVersionsBlock } from './PostVersionsBlock'
import { useLive } from './use-live'

/** A method in a conversation: the same post without and with it, or what it was drawn from. */
export function MethodBlock({
    projectId,
    methodId,
    place,
}: {
    readonly projectId: string
    readonly methodId: string
    readonly place: BlockPlace
}) {
    const { say, theme, locale } = useApp()
    const router = useRouter()
    const live = useLive<ProjectMethod>(
        queryKeys.projectMethod(projectId, methodId, locale),
        connection => readMethod(connection, projectId, methodId, locale),
        place.moved
    )
    const [reading, setReading] = useState(false)
    const [writing, setWriting] = useState(false)
    const method = live.value
    // Said again with other words, it is answered further down.
    if (method === undefined || (place.again && method.state === 'waiting')) return null
    const { trial, name } = method
    const answer = (keep: boolean, text?: MethodWords) =>
        void live
            .change(connection =>
                answerMethod(
                    connection,
                    method,
                    { keep, ...(text === undefined ? {} : { text }) },
                    locale
                )
            )
            .then(done => {
                if (done) setWriting(false)
            })
    const link = (label: string, onPress: () => void) => (
        <Pressable
            accessibilityRole="button"
            disabled={live.pending}
            onPress={onPress}
            style={({ pressed }) => ({
                alignSelf: 'flex-start',
                justifyContent: 'center',
                minHeight: 44,
                opacity: pressed || live.pending ? 0.6 : 1,
            })}>
            <Text style={{ color: theme.accent, fontFamily: fontFor(500, locale), fontSize: 15 }}>
                {label}
            </Text>
        </Pressable>
    )
    if (method.state !== 'waiting')
        return (
            <View style={{ gap: 10 }}>
                {method.state === 'kept' ? (
                    <Sheet>
                        <Words strong>{say('method_kept_message', { name })}</Words>
                        <Words muted small>
                            {say('method_scope_note', { project: method.projectName })}
                        </Words>
                        <View style={{ flexDirection: 'row', gap: 24, marginBottom: -8 }}>
                            {link(say('common_view'), () =>
                                router.push({
                                    pathname: '/project-method',
                                    params: { projectId, method: method.id },
                                })
                            )}
                            {method.canDecide
                                ? link(
                                      say('common_undo'),
                                      () =>
                                          void live.change(async connection => {
                                              await removeMethod(connection, projectId, methodId)
                                              return readMethod(
                                                  connection,
                                                  projectId,
                                                  methodId,
                                                  locale
                                              )
                                          })
                                  )
                                : null}
                        </View>
                    </Sheet>
                ) : (
                    <Quiet>
                        {say(
                            method.state === 'refused'
                                ? studioKey('method_refused_message')
                                : studioKey('method_removed_message'),
                            { name }
                        )}
                    </Quiet>
                )}
                {method.state === 'removed' && method.canDecide
                    ? link(
                          say('common_undo'),
                          () =>
                              void live.change(connection =>
                                  restoreMethod(connection, projectId, methodId, locale)
                              )
                      )
                    : null}
                {trial?.versionsId == null ? null : (
                    <PostVersionsBlock
                        projectId={projectId}
                        versionsId={trial.versionsId}
                        place={place}
                    />
                )}
            </View>
        )
    const words = (
        <Sheet>
            <View>
                <Words strong>{name}</Words>
                <Words muted small>
                    {methodOrigin(method, say, locale)}
                </Words>
            </View>
            <MethodLines lines={method.lines} />
        </Sheet>
    )
    return (
        <View style={{ gap: 10 }}>
            {trial !== null ? (
                <MethodPair without={trial.without} using={trial.with} name={name} />
            ) : writing ? (
                <MethodEditor
                    method={method}
                    pending={live.pending}
                    saveLabel={say('voice_keep_button')}
                    onSave={text => answer(true, text)}
                    onCancel={() => setWriting(false)}
                />
            ) : (
                <>
                    {method.portraits.map(portrait => (
                        <MethodPortraitCard key={portrait.id} portrait={portrait} />
                    ))}
                    {words}
                </>
            )}
            {writing ? null : method.canDecide ? (
                <View style={actionRow}>
                    <ActionButton
                        label={say(
                            trial === null
                                ? studioKey('voice_keep_button')
                                : studioKey('method_keep_button')
                        )}
                        disabled={live.pending}
                        style={actionKey}
                        onPress={() => answer(true)}
                    />
                    {trial === null ? (
                        <ActionButton
                            variant="secondary"
                            label={say('voice_correct_button')}
                            disabled={live.pending}
                            style={actionKey}
                            onPress={() => setWriting(true)}
                        />
                    ) : null}
                    <ActionButton
                        variant="secondary"
                        label={say(
                            trial === null
                                ? studioKey('voice_refuse_button')
                                : studioKey('source_add_refuse_button')
                        )}
                        disabled={live.pending}
                        style={actionKey}
                        onPress={() => answer(false)}
                    />
                </View>
            ) : (
                <Quiet>{say('voice_ask_editor_message')}</Quiet>
            )}
            {live.failed === null ? null : (
                <Text
                    accessibilityRole="alert"
                    style={{ color: theme.danger, fontFamily: fontFor(400, locale), fontSize: 14 }}>
                    {say(methodProblem(live.failed))}
                </Text>
            )}
            {writing ? null : (
                <Quiet>{say('method_scope_note', { project: method.projectName })}</Quiet>
            )}
            {trial === null ? null : (
                <>
                    {reading ? words : null}
                    {link(
                        say(reading ? studioKey('common_close') : studioKey('method_read_button')),
                        () => setReading(!reading)
                    )}
                </>
            )}
        </View>
    )
}
