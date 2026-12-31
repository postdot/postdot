import type { Project } from '@postdot/client'
import { useRouter } from 'expo-router'
import { useState } from 'react'
import { Pressable, Text, View } from 'react-native'

import {
    MethodEditor,
    MethodLines,
    MethodPair,
    MethodPortraitCard,
    Sheet,
    Words,
} from '../components/methods/MethodParts'
import { Page } from '../components/PageState'
import { ActionButton } from '../components/primitives/ActionButton'
import { PageScroll } from '../components/primitives/PageScroll'
import { ErrorBanner } from '../components/ui'
import { isAuthenticationError, MobileApiError, type SharedConnection } from '../lib/api'
import {
    addMethod,
    correctMethod,
    methodOrigin,
    methodProblem,
    previewMethod,
    readMethods,
    removeMethod,
    restoreMethod,
    type ProjectMethods,
} from '../lib/methods'
import { queryCache, queryKeys } from '../lib/query-cache'
import { useApp } from '../lib/state'
import { studioKey } from '../lib/studio-messages'
import { contentTextStyle } from '../lib/text-direction'
import { fontFor, RADIUS } from '../lib/theme'
import { useCachedQuery } from '../lib/use-query'

function useMethods(projectId: string) {
    const { connection, locale } = useApp()
    return useCachedQuery(
        connection === null ? null : `${queryKeys.projectMethods(projectId)}:${locale}`,
        async signal =>
            (connection === null
                ? null
                : await readMethods(connection, projectId, locale, signal)) ?? {
                methods: [],
                library: [],
                canManage: false,
                canTry: false,
            }
    )
}

/** The methods Postdot comes with, each shown by a post. The ones in use are filled. */
export function ProjectMethodsScreen({
    project,
    onClose,
}: {
    readonly project: Project
    readonly onClose: () => void
}) {
    const { say } = useApp()
    const query = useMethods(project.id)
    return (
        <Page title={say('method_library_title')} onClose={onClose} query={query}>
            {({ library }) => <Library project={project} library={library} />}
        </Page>
    )
}

function Library({
    project,
    library,
}: {
    readonly project: Project
    readonly library: ProjectMethods['library']
}) {
    const { say, theme, locale } = useApp()
    const router = useRouter()
    return (
        <PageScroll contentContainerStyle={{ padding: 16, paddingBottom: 48, gap: 10 }}>
            <Words muted small>
                {say('method_library_description')}
            </Words>
            {library.map(method => {
                const chosen = method.methodId !== null
                const line = (text: string, strong: boolean, small = false) => (
                    <Text
                        style={{
                            color: chosen ? theme.background : theme.ink,
                            fontFamily: fontFor(strong ? 600 : 400, locale),
                            fontSize: small ? 14 : 16,
                            lineHeight: small ? 20 : 24,
                            opacity: small ? 0.75 : 1,
                            ...contentTextStyle(text),
                        }}>
                        {text}
                    </Text>
                )
                return (
                    <Pressable
                        key={method.key}
                        accessibilityRole="button"
                        accessibilityState={{ selected: chosen }}
                        onPress={() =>
                            router.push({
                                pathname: '/project-method',
                                params: { projectId: project.id, method: method.key },
                            })
                        }
                        style={({ pressed }) => ({
                            gap: 4,
                            padding: 14,
                            borderRadius: RADIUS,
                            borderCurve: 'continuous',
                            backgroundColor: chosen ? theme.ink : theme.surface,
                            opacity: pressed ? 0.7 : 1,
                        })}>
                        {line(method.name, true)}
                        {line(method.example, false)}
                        {chosen
                            ? line(
                                  say('method_in_project_label', { project: project.name }),
                                  false,
                                  true
                              )
                            : null}
                    </Pressable>
                )
            })}
        </PageScroll>
    )
}

/** One method, whole: what it does to their latest post, all it says, and where it comes from. */
export function ProjectMethodScreen({
    project,
    shown,
    correct,
    onClose,
}: {
    readonly project: Project
    /** The key of one of ours, or a method of the project. */
    readonly shown: string
    readonly correct: boolean
    readonly onClose: () => void
}) {
    const { say, locale, connection, expireSession } = useApp()
    const query = useMethods(project.id)
    const [removed, setRemoved] = useState<ProjectMethods['methods'][number] | null>(null)
    const [writing, setWriting] = useState(correct)
    const [busy, setBusy] = useState(false)
    const [trying, setTrying] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const [effect, setEffect] = useState<{
        readonly without: string
        readonly with: string
    } | null>(null)
    async function act(work: (connection: SharedConnection) => Promise<unknown>) {
        if (busy || connection === null) return false
        setBusy(true)
        setError(null)
        try {
            await work(connection)
            return true
        } catch (caught) {
            if (isAuthenticationError(caught)) void expireSession()
            setError(say(methodProblem(caught instanceof MobileApiError ? caught.code : null)))
            return false
        } finally {
            setBusy(false)
            queryCache.invalidate(queryKeys.projectMethods(project.id))
        }
    }
    const { data } = query
    const used = data?.methods.find(method => method.id === shown || method.key === shown)
    const ours = data?.library.find(method => method.key === (used?.key ?? shown))
    const one = used ?? ours
    return (
        <Page title={one?.name ?? say('method_library_title')} onClose={onClose} query={query}>
            {({ canManage, canTry, library }) =>
                removed !== null ? (
                    <PageScroll contentContainerStyle={{ padding: 16, gap: 12 }}>
                        {error === null ? null : <ErrorBanner message={error} />}
                        <Words>{say('method_removed_message', { name: removed.name })}</Words>
                        <ActionButton
                            label={say('common_undo')}
                            disabled={busy}
                            onPress={() =>
                                void act(connection =>
                                    restoreMethod(connection, project.id, removed.id, locale)
                                ).then(done => {
                                    if (done) setRemoved(null)
                                })
                            }
                        />
                    </PageScroll>
                ) : one === undefined ? (
                    // It is no longer there: the others are.
                    <Library project={project} library={library} />
                ) : (
                    <PageScroll
                        keyboardShouldPersistTaps="handled"
                        contentContainerStyle={{ padding: 16, paddingBottom: 48, gap: 16 }}>
                        {error === null ? null : <ErrorBanner message={error} />}
                        {used === undefined ? (
                            canManage && ours !== undefined ? (
                                <ActionButton
                                    label={say('method_add_to_button', { project: project.name })}
                                    disabled={busy}
                                    onPress={() =>
                                        void act(connection =>
                                            addMethod(connection, project.id, ours.key, locale)
                                        )
                                    }
                                />
                            ) : null
                        ) : (
                            <Words muted small>
                                {say('method_in_project_label', { project: project.name })}
                            </Words>
                        )}
                        {used?.portraits.map(portrait => (
                            <MethodPortraitCard key={portrait.id} portrait={portrait} />
                        ))}
                        {!canManage || !canTry || writing ? null : effect === null ? (
                            <ActionButton
                                variant="secondary"
                                label={say(
                                    trying
                                        ? studioKey('method_trying_message')
                                        : studioKey('method_try_button')
                                )}
                                disabled={busy}
                                onPress={() => {
                                    setTrying(true)
                                    void act(async connection =>
                                        setEffect(
                                            await previewMethod(
                                                connection,
                                                project.id,
                                                used?.id ?? shown
                                            )
                                        )
                                    ).finally(() => setTrying(false))
                                }}
                            />
                        ) : (
                            <View style={{ gap: 8 }}>
                                <Words muted small>
                                    {say('method_last_post_title')}
                                </Words>
                                <MethodPair without={effect.without} using={effect.with} />
                            </View>
                        )}
                        {writing && used !== undefined ? (
                            <MethodEditor
                                method={used}
                                pending={busy}
                                saveLabel={say('common_save')}
                                onCancel={() => setWriting(false)}
                                onSave={words =>
                                    void act(connection =>
                                        correctMethod(connection, used, words, locale)
                                    ).then(done => {
                                        if (done) setWriting(false)
                                    })
                                }
                            />
                        ) : (
                            <View style={{ gap: 8 }}>
                                <Words muted small>
                                    {say('method_lines_title')}
                                </Words>
                                <Sheet>
                                    <MethodLines lines={one.lines} />
                                </Sheet>
                                <Words muted small>
                                    {`${used === undefined ? say('method_origin_postdot_label') : methodOrigin(used, say, locale)}\n${say('method_wins_note')}`}
                                </Words>
                            </View>
                        )}
                        {used === undefined || !canManage || writing ? null : (
                            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                                <ActionButton
                                    variant="secondary"
                                    label={say('voice_correct_button')}
                                    disabled={busy}
                                    style={{ flexGrow: 1 }}
                                    onPress={() => setWriting(true)}
                                />
                                <ActionButton
                                    variant="secondary"
                                    label={say('common_remove')}
                                    disabled={busy}
                                    style={{ flexGrow: 1 }}
                                    onPress={() =>
                                        void act(connection =>
                                            removeMethod(connection, project.id, used.id)
                                        ).then(done => {
                                            if (done) setRemoved(used)
                                        })
                                    }
                                />
                            </View>
                        )}
                    </PageScroll>
                )
            }
        </Page>
    )
}
