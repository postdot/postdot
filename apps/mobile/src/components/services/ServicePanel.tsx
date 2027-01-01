import * as Clipboard from 'expo-clipboard'
import { useEffect, useEffectEvent, useState, type ReactNode } from 'react'
import { ActivityIndicator, Linking, Text, TextInput, View } from 'react-native'

import { isAuthenticationError } from '../../lib/api'
import { askBefore } from '../../lib/ask'
import { botWords } from '../../lib/bot-words'
import type { ProjectSource } from '../../lib/project-sources'
import { queryKeys } from '../../lib/query-cache'
import {
    addReadable,
    connectWithKey,
    disconnect,
    findReadable,
    pollDevice,
    readServices,
    repositoryAddress,
    serviceNames,
    serviceRefusal,
    startDevice,
    type DeviceCode,
    type Readable,
    type ServiceConnection,
    type ServiceId,
} from '../../lib/services'
import { useApp } from '../../lib/state'
import { studioKey } from '../../lib/studio-messages'
import { contentTextStyle } from '../../lib/text-direction'
import { fontFor, RADIUS } from '../../lib/theme'
import { useCachedQuery } from '../../lib/use-query'
import { SolarIcon } from '../Icon'
import { Words } from '../methods/MethodParts'
import { ActionButton } from '../primitives/ActionButton'
import { TextField } from '../primitives/TextField'
import { showToast } from '../Toast'
import { LoadingRow } from '../ui'

/** The page of GitHub that makes a key, filled in: reading only, for as long as GitHub allows. */
const newKeyAddress =
    'https://github.com/settings/personal-access-tokens/new?name=Postdot&contents=read&issues=read&expires_in=366'
const integrationsAddress = 'https://www.notion.so/profile/integrations'

export const same = (a: string | null, b: string) => a?.toLowerCase() === b.toLowerCase()

/**
 * One service of a project, from the key to what it reads: on the page of the project, and on a
 * card of a conversation. What is typed goes to the server and nowhere else.
 */
export function ServicePanel({
    project,
    service,
    sources,
    about,
    reconnect = false,
    onGiven,
}: {
    readonly project: { readonly id: string; readonly name: string }
    readonly service: ServiceId
    readonly sources: readonly ProjectSource[]
    /** The repository it is for: added as soon as the key opens it. */
    readonly about?: string | undefined
    /** Its access ended: the steps come first. */
    readonly reconnect?: boolean
    /** Something was added. */
    readonly onGiven?: () => void
}) {
    const { say, t, theme, connection, expireSession } = useApp()
    const query = useCachedQuery(
        connection === null ? null : queryKeys.projectServices(project.id),
        async () => (connection === null ? null : readServices(connection, project.id))
    )
    const [again, setAgain] = useState(reconnect)
    const [wide, setWide] = useState(false)
    const [busy, setBusy] = useState(false)
    const [problem, setProblem] = useState<string | null>(null)
    const held = query.data?.connections.find(row => row.service === service)
    const active = held?.state === 'active' && !again

    async function run(work: () => Promise<unknown>): Promise<boolean> {
        setBusy(true)
        setProblem(null)
        try {
            await work()
            return true
        } catch (caught) {
            if (isAuthenticationError(caught)) void expireSession()
            else setProblem(serviceRefusal(service, caught, say))
            return false
        } finally {
            setBusy(false)
        }
    }
    const add = (
        to: Pick<ServiceConnection, 'id' | 'service'>,
        item: Pick<Readable, 'id' | 'address'>
    ) =>
        run(async () => {
            await addReadable(
                connection!,
                project.id,
                to,
                item.id,
                sources.find(({ address }) => same(address, item.address))
            )
            onGiven?.()
        })
    async function connected() {
        const now = await readServices(connection!, project.id)
        setAgain(false)
        void query.refresh()
        const given = now.connections.find(row => row.service === service && row.state === 'active')
        if (about !== undefined && given !== undefined)
            await add(given, { id: about, address: repositoryAddress(about) })
    }
    if (connection === null) return null
    if (query.data == null)
        return query.error === null ? (
            <LoadingRow label={t('common_loading')} />
        ) : (
            <Trouble onRetry={() => void query.refresh()}>
                {serviceRefusal(service, query.error, say)}
            </Trouble>
        )
    return (
        <View style={{ gap: 14 }}>
            {problem === null ? null : <Trouble>{problem}</Trouble>}
            {!active ? (
                <Connect
                    project={project}
                    service={service}
                    held={held}
                    device={service === 'github' && query.data.deviceAvailable}
                    busy={busy}
                    onKey={key =>
                        run(async () => {
                            await connectWithKey(connection, project.id, service, key, held?.id)
                            await connected()
                        })
                    }
                    onConnected={() => void run(connected)}
                />
            ) : about !== undefined && !wide ? (
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                    <ActionButton
                        label={say(problem === null ? 'common_add' : 'common_retry')}
                        loading={busy}
                        disabled={busy}
                        onPress={() =>
                            void add(held, { id: about, address: repositoryAddress(about) })
                        }
                    />
                    {problem === null ? null : (
                        <ActionButton
                            variant="ghost"
                            label={say('github_find_label')}
                            onPress={() => setWide(true)}
                        />
                    )}
                </View>
            ) : (
                <Choose
                    project={project}
                    service={service}
                    held={held}
                    sources={sources}
                    busy={busy}
                    onAdd={item => void add(held, item)}
                />
            )}
            {active && about === undefined ? (
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                    <ActionButton
                        variant="ghost"
                        label={say('service_other_key_button')}
                        onPress={() => setAgain(true)}
                    />
                    <ActionButton
                        variant="ghost"
                        label={say('service_disconnect_button')}
                        disabled={busy}
                        onPress={() => {
                            const names = sources
                                .filter(({ connectionId }) => connectionId === held.id)
                                .map(({ name }) => name)
                            askBefore(
                                {
                                    title: say('service_disconnect_title', {
                                        service: serviceNames[service],
                                    }),
                                    detail: [
                                        ...(names.length === 0
                                            ? []
                                            : [
                                                  say('service_disconnect_copies_message', {
                                                      names: names.join(', '),
                                                  }),
                                              ]),
                                        say('service_disconnect_key_message', {
                                            service: serviceNames[service],
                                        }),
                                    ].join(' '),
                                    yes: say('service_disconnect_button'),
                                    no: t('common_cancel'),
                                },
                                () =>
                                    void run(async () => {
                                        await disconnect(connection, project.id, held)
                                        await query.refresh()
                                    })
                            )
                        }}
                    />
                    {busy ? <ActivityIndicator color={theme.action} /> : null}
                </View>
            ) : null}
        </View>
    )
}

export function Trouble({
    children,
    onRetry,
}: {
    readonly children: string
    readonly onRetry?: () => void
}) {
    const { say, theme, locale } = useApp()
    return (
        <View style={{ gap: 8, alignItems: 'flex-start' }}>
            <Text
                accessibilityLiveRegion="polite"
                style={{
                    color: theme.danger,
                    fontFamily: fontFor(400, locale),
                    fontSize: 15,
                    lineHeight: 21,
                }}>
                {children}
            </Text>
            {onRetry === undefined ? null : (
                <ActionButton variant="secondary" label={say('common_retry')} onPress={onRetry} />
            )}
        </View>
    )
}

function Step({ number, children }: { readonly number: number; readonly children: ReactNode }) {
    const { theme, locale } = useApp()
    return (
        <View style={{ flexDirection: 'row', gap: 12 }}>
            <View
                style={{
                    width: 26,
                    height: 26,
                    alignItems: 'center',
                    justifyContent: 'center',
                    borderRadius: RADIUS,
                    backgroundColor: theme.recessed,
                }}>
                <Text style={{ color: theme.ink, fontFamily: fontFor(500, locale), fontSize: 14 }}>
                    {number}
                </Text>
            </View>
            <View style={{ flex: 1, gap: 10, alignItems: 'flex-start' }}>{children}</View>
        </View>
    )
}

/** Where a key goes, said where it is typed. */
export function PrivateNote() {
    const { say, theme, locale } = useApp()
    return (
        <View style={{ flexDirection: 'row', gap: 6 }}>
            <View style={{ paddingTop: 2 }}>
                <SolarIcon name="lock" size={15} color={theme.muted} />
            </View>
            <Text
                style={{
                    flex: 1,
                    color: theme.muted,
                    fontFamily: fontFor(400, locale),
                    fontSize: 13,
                    lineHeight: 19,
                }}>
                {say('connect_private_note')}
            </Text>
        </View>
    )
}

function Connect({
    project,
    service,
    held,
    device,
    busy,
    onKey,
    onConnected,
}: {
    readonly project: { readonly id: string; readonly name: string }
    readonly service: ServiceId
    readonly held: ServiceConnection | undefined
    readonly device: boolean
    readonly busy: boolean
    readonly onKey: (key: string) => Promise<boolean>
    readonly onConnected: () => void
}) {
    const { say, t } = useApp()
    const [key, setKey] = useState('')
    const [withKey, setWithKey] = useState(false)
    const github = service === 'github'
    const open = (url: string) =>
        void Linking.openURL(url).catch(() => showToast(t('pub_action_failed')))
    const words = { bots: botWords(say).bots, project: project.name }
    return (
        <View style={{ gap: 16 }}>
            <Words muted small>
                {held === undefined
                    ? say(
                          github
                              ? studioKey('github_connect_description')
                              : studioKey('notion_connect_description'),
                          words
                      )
                    : say(
                          github
                              ? studioKey('github_reconnect_description')
                              : studioKey('notion_reconnect_description')
                      )}
            </Words>
            {device && !withKey ? (
                <WithCode
                    projectId={project.id}
                    held={held}
                    onConnected={onConnected}
                    onKey={() => setWithKey(true)}
                />
            ) : (
                <>
                    <Step number={1}>
                        <Words>
                            {say(
                                github
                                    ? studioKey('github_key_create_message')
                                    : studioKey('notion_key_create_message')
                            )}
                        </Words>
                        <ActionButton
                            variant="secondary"
                            label={say(
                                github
                                    ? studioKey('github_key_create_button')
                                    : studioKey('notion_key_create_button')
                            )}
                            onPress={() => open(github ? newKeyAddress : integrationsAddress)}
                        />
                    </Step>
                    {github ? null : (
                        <Step number={2}>
                            <Words>{say('notion_key_share_message')}</Words>
                        </Step>
                    )}
                    <Step number={github ? 2 : 3}>
                        <View style={{ alignSelf: 'stretch', gap: 10 }}>
                            <TextField
                                label={say(
                                    github
                                        ? studioKey('service_key_label')
                                        : studioKey('notion_key_label')
                                )}
                                value={key}
                                onChangeText={setKey}
                                placeholder={github ? 'github_pat_…' : 'ntn_…'}
                                secureTextEntry
                                autoComplete="off"
                                editable={!busy}
                                ltr
                            />
                            <ActionButton
                                label={
                                    held === undefined
                                        ? say('provider_connect_title', {
                                              provider: serviceNames[service],
                                          })
                                        : say('service_reconnect_button')
                                }
                                loading={busy}
                                disabled={busy || key.trim() === ''}
                                onPress={() =>
                                    void onKey(key.trim()).then(done => done && setKey(''))
                                }
                            />
                            <PrivateNote />
                        </View>
                    </Step>
                </>
            )}
        </View>
    )
}

/** A short code typed on GitHub, when an administrator prepared the application. */
function WithCode({
    projectId,
    held,
    onConnected,
    onKey,
}: {
    readonly projectId: string
    readonly held: ServiceConnection | undefined
    readonly onConnected: () => void
    readonly onKey: () => void
}) {
    const { say, t, connection, theme } = useApp()
    const [code, setCode] = useState<DeviceCode | null>(null)
    const [problem, setProblem] = useState<string | null>(null)
    async function start() {
        setProblem(null)
        try {
            setCode(await startDevice(connection!, projectId, held?.id))
        } catch (caught) {
            setProblem(serviceRefusal('github', caught, say))
        }
    }
    const check = useEffectEvent(async (current: DeviceCode): Promise<number | null> => {
        const answer = await pollDevice(connection!, projectId, current.flowId)
        if (['pending', 'slow_down'].includes(answer.state))
            return answer.nextPollAt ?? Date.now() + 5_000
        setCode(null)
        if (answer.state === 'done') onConnected()
        else
            setProblem(
                say(
                    answer.state === 'expired'
                        ? studioKey('github_code_expired_message')
                        : studioKey('github_code_refused_message')
                )
            )
        return null
    })
    useEffect(() => {
        if (code === null) return
        let timer: ReturnType<typeof setTimeout> | undefined
        let over = false
        const wait = (until: number) => {
            timer = setTimeout(
                () =>
                    void check(code)
                        // The network blinked: the code still stands.
                        .catch(() => (Date.now() < code.expiresAt ? Date.now() + 5_000 : null))
                        .then(next => {
                            if (!over && next !== null) wait(next)
                        }),
                Math.max(1_000, until - Date.now())
            )
        }
        wait(code.nextPollAt)
        return () => {
            over = true
            clearTimeout(timer)
        }
    }, [code])
    if (code === null)
        return (
            <View style={{ gap: 10 }}>
                {problem === null ? null : <Trouble>{problem}</Trouble>}
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                    <ActionButton
                        label={say('provider_connect_title', { provider: 'GitHub' })}
                        onPress={() => void start()}
                    />
                    <ActionButton
                        variant="ghost"
                        label={say('github_key_instead_button')}
                        onPress={onKey}
                    />
                </View>
            </View>
        )
    return (
        <View style={{ gap: 12, alignItems: 'flex-start' }}>
            <Words>{say('github_code_message')}</Words>
            <Text
                selectable
                style={{
                    color: theme.ink,
                    fontFamily: fontFor(600, 'en'),
                    fontSize: 26,
                    letterSpacing: 2,
                    writingDirection: 'ltr',
                }}>
                {code.userCode}
            </Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                <ActionButton
                    label={say('github_code_open_button')}
                    onPress={() =>
                        void Clipboard.setStringAsync(code.userCode)
                            .then(() => Linking.openURL(code.verificationUri))
                            .catch(() => showToast(t('pub_action_failed')))
                    }
                />
                <ActionButton
                    variant="ghost"
                    label={t('common_cancel')}
                    onPress={() => {
                        void pollDevice(connection!, projectId, code.flowId, true).catch(() => {})
                        setCode(null)
                    }}
                />
            </View>
            <Words muted small>
                {say('github_code_waiting_message')}
            </Words>
        </View>
    )
}

/** What the connection opens; a press adds one to what the project reads. */
function Choose({
    project,
    service,
    held,
    sources,
    busy,
    onAdd,
}: {
    readonly project: { readonly id: string; readonly name: string }
    readonly service: ServiceId
    readonly held: ServiceConnection
    readonly sources: readonly ProjectSource[]
    readonly busy: boolean
    readonly onAdd: (item: Readable) => void
}) {
    const { say, t, theme, locale, connection } = useApp()
    const [words, setWords] = useState('')
    const [found, setFound] = useState<readonly Readable[] | null>(null)
    const [problem, setProblem] = useState<string | null>(null)
    const github = service === 'github'
    // GitHub gives its whole list; Notion is asked for a title, once the typing pauses.
    const asked = github ? '' : words.trim()
    const look = useEffectEvent(async (current: () => boolean) => {
        try {
            const items = await findReadable(connection!, project.id, held, asked)
            if (!current()) return
            setFound(items)
            setProblem(null)
        } catch (caught) {
            if (current()) setProblem(serviceRefusal(service, caught, say))
        }
    })
    useEffect(() => {
        let over = false
        const timer = setTimeout(() => void look(() => !over), github ? 0 : 400)
        return () => {
            over = true
            clearTimeout(timer)
        }
    }, [asked, held.id, github])
    const shown = (found ?? []).filter(
        ({ name }) => !github || name.toLowerCase().includes(words.trim().toLowerCase())
    )
    const label = say(github ? studioKey('github_find_label') : studioKey('notion_find_label'))
    return (
        <View style={{ gap: 10 }}>
            <Words muted small>
                {github && found?.length === 0
                    ? say('github_no_repositories_message')
                    : say(
                          github
                              ? studioKey('github_repositories_description')
                              : studioKey('notion_pages_description'),
                          {
                              project: project.name,
                          }
                      )}
            </Words>
            {github && (found?.length ?? 0) <= 8 ? null : (
                <TextInput
                    accessibilityLabel={label}
                    placeholder={label}
                    placeholderTextColor={theme.muted}
                    autoCapitalize="none"
                    autoCorrect={false}
                    value={words}
                    onChangeText={setWords}
                    style={{
                        minHeight: 46,
                        paddingHorizontal: 12,
                        borderRadius: RADIUS,
                        backgroundColor: theme.recessed,
                        color: theme.ink,
                        fontFamily: fontFor(400, locale),
                        fontSize: 16,
                        ...contentTextStyle(words || label),
                    }}
                />
            )}
            {problem === null ? null : <Trouble>{problem}</Trouble>}
            {found === null && problem === null ? <LoadingRow label={t('common_loading')} /> : null}
            {shown.slice(0, 40).map(item => {
                const source = sources.find(({ address }) => same(address, item.address))
                const isRead =
                    source !== undefined &&
                    (source.connectionId != null || source.state !== 'failed')
                return (
                    <View
                        key={item.id}
                        style={{
                            flexDirection: 'row',
                            alignItems: 'center',
                            gap: 10,
                            minHeight: 48,
                        }}>
                        <Text
                            numberOfLines={1}
                            style={{
                                flex: 1,
                                color: theme.ink,
                                fontFamily: fontFor(400, locale),
                                fontSize: 16,
                                ...contentTextStyle(item.name),
                            }}>
                            {item.name}
                        </Text>
                        {isRead ? (
                            <Words muted small>
                                {say('service_added_label')}
                            </Words>
                        ) : (
                            <ActionButton
                                variant="secondary"
                                label={say('common_add')}
                                accessibilityLabel={`${say('common_add')}, ${item.name}`}
                                disabled={busy}
                                onPress={() => onAdd(item)}
                            />
                        )}
                    </View>
                )
            })}
            {found !== null && shown.length === 0 && words.trim() !== '' ? (
                <Words muted small>
                    {say('search_empty')}
                </Words>
            ) : null}
        </View>
    )
}
