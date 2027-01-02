import { projectSourceLimits } from '@postdot/core'
import * as Clipboard from 'expo-clipboard'
import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { ActivityIndicator, Linking, Pressable, Text, TextInput, View } from 'react-native'

import { isAuthenticationError, MobileApiError } from '../../lib/api'
import { askBefore } from '../../lib/ask'
import { readSignInWays } from '../../lib/browser-sign-in'
import { formatList } from '../../lib/list-format'
import { formatFileSize } from '../../lib/media-library'
import type { ProjectSource } from '../../lib/project-sources'
import { queryKeys } from '../../lib/query-cache'
import {
    addReadable,
    connectWithKey,
    disconnect,
    findDriveFiles,
    findGithubPage,
    findNotionPage,
    findSlackPage,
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
    const { locale, say, t, theme, connection, expireSession } = useApp()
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
    const add = async (
        to: Pick<ServiceConnection, 'id' | 'service'>,
        ...items: readonly (Pick<Readable, 'id' | 'address'> & { readonly name?: string })[]
    ) => {
        setBusy(true)
        setProblem(null)
        const notAdded: string[] = []
        let why = ''
        let addedAny = false
        for (const [index, item] of items.entries()) {
            try {
                await addReadable(
                    connection!,
                    project.id,
                    to,
                    item.id,
                    sources.find(({ address }) => same(address, item.address))
                )
                addedAny = true
            } catch (caught) {
                if (isAuthenticationError(caught)) {
                    void expireSession()
                    break
                }
                notAdded.push(item.name ?? item.id)
                why = serviceRefusal(service, caught, say)
                // The project limit ends the round; any other failure skips only this
                // file and goes on with the next ones.
                if (caught instanceof MobileApiError && caught.code === 'source_limit_reached') {
                    for (const rest of items.slice(index + 1)) notAdded.push(rest.name ?? rest.id)
                    break
                }
            }
        }
        if (addedAny) onGiven?.()
        if (notAdded.length > 0)
            setProblem(
                items.length === 1
                    ? why
                    : `${why} ${say('drive_not_added_message', { names: formatList(locale, notAdded) })}`
            )
        setBusy(false)
    }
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
            {!active && service === 'google-drive' ? (
                <InStudio
                    project={project}
                    held={held}
                    label={
                        held === undefined
                            ? say('provider_connect_title', { provider: serviceNames[service] })
                            : say('service_reconnect_button')
                    }
                    onLook={() => void query.refresh()}
                    onApproved={() => void run(connected)}>
                    {say(
                        held === undefined
                            ? studioKey('drive_access_note')
                            : studioKey('drive_reconnect_description')
                    )}
                </InStudio>
            ) : !active ? (
                <Connect
                    project={project}
                    service={service}
                    about={about}
                    held={held}
                    device={service === 'github' && query.data.deviceAvailable}
                    createUrl={query.data.slack?.createUrl}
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
                    onAdd={(...items) => void add(held, ...items)}
                    onLook={() => void query.refresh()}
                />
            )}
            {held !== undefined && about === undefined ? (
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                    {active && service !== 'google-drive' ? (
                        <ActionButton
                            variant="ghost"
                            label={say('service_other_key_button')}
                            onPress={() => setAgain(true)}
                        />
                    ) : null}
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
                                                      names: formatList(locale, names),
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
    about,
    held,
    device,
    createUrl,
    busy,
    onKey,
    onConnected,
}: {
    readonly project: { readonly id: string; readonly name: string }
    readonly service: ServiceId
    /** The repository it is for. */
    readonly about: string | undefined
    readonly held: ServiceConnection | undefined
    readonly device: boolean
    readonly createUrl?: string
    readonly busy: boolean
    readonly onKey: (key: string) => Promise<boolean>
    readonly onConnected: () => void
}) {
    const { say, t, theme, locale } = useApp()
    const [key, setKey] = useState('')
    const [withKey, setWithKey] = useState(false)
    const github = service === 'github'
    const slack = service === 'slack'
    const open = (url: string) =>
        void Linking.openURL(url).catch(() => showToast(t('pub_action_failed')))
    return (
        <View style={{ gap: 12 }}>
            {held === undefined ? null : (
                <Words small>
                    {say(
                        github
                            ? studioKey('github_reconnect_description')
                            : slack
                              ? studioKey('slack_reconnect_description')
                              : studioKey('notion_reconnect_description')
                    )}
                </Words>
            )}
            {device && !withKey ? (
                <WithCode
                    projectId={project.id}
                    held={held}
                    onConnected={onConnected}
                    onKey={() => setWithKey(true)}
                />
            ) : (
                <>
                    <Pressable
                        accessibilityRole="link"
                        onPress={() =>
                            open(
                                github
                                    ? newKeyAddress
                                    : slack
                                      ? (createUrl ?? 'https://api.slack.com/apps')
                                      : integrationsAddress
                            )
                        }
                        style={({ pressed }) => ({
                            justifyContent: 'center',
                            minHeight: 48,
                            opacity: pressed ? 0.6 : 1,
                        })}>
                        <Text
                            style={{
                                color: theme.accent,
                                fontFamily: fontFor(500, locale),
                                fontSize: 16,
                                lineHeight: 22,
                            }}>
                            {say(
                                github
                                    ? studioKey('github_key_create_button')
                                    : slack
                                      ? studioKey('slack_create_button')
                                      : studioKey('notion_key_create_button')
                            )}
                        </Text>
                        <Words muted small>
                            {github
                                ? about === undefined
                                    ? say('github_key_create_message')
                                    : say('github_key_one_message', { repository: about })
                                : slack
                                  ? say('slack_create_message')
                                  : say('notion_key_share_message')}
                        </Words>
                    </Pressable>
                    <TextField
                        label={say('service_key_label')}
                        value={key}
                        onChangeText={setKey}
                        secureTextEntry
                        autoComplete="off"
                        editable={!busy}
                        ltr
                    />
                    <ActionButton
                        label={
                            held === undefined
                                ? say('provider_connect_title', { provider: serviceNames[service] })
                                : say('service_reconnect_button')
                        }
                        loading={busy}
                        disabled={busy || key.trim() === ''}
                        onPress={() => void onKey(key.trim()).then(done => done && setKey(''))}
                    />
                    <PrivateNote />
                </>
            )}
        </View>
    )
}

/**
 * Google comes back to the browser it was opened from, signed in to Studio: the app opens that page
 * there, and sees the connection once it is given.
 */
function InStudio({
    project,
    held,
    label,
    quiet = false,
    children,
    onLook,
    onApproved,
}: {
    readonly project: { readonly id: string }
    readonly held: ServiceConnection | undefined
    readonly label: string
    readonly quiet?: boolean
    readonly children?: string
    readonly onLook: () => void
    readonly onApproved: () => void
}) {
    const { say, t, connection } = useApp()
    const grant = held?.state === 'active' ? `${held.id}:${held.expiresAt}` : null
    /** What the connection was when the person left; undefined while nobody is waited for. */
    const [left, setLeft] = useState<{ readonly grant: string | null } | undefined>(undefined)
    const [problem, setProblem] = useState<string | null>(null)
    const waiting = left !== undefined
    const approved = waiting && grant !== null && grant !== left.grant
    const look = useEffectEvent(onLook)
    const tell = useEffectEvent(() => {
        setLeft(undefined)
        onApproved()
    })
    useEffect(() => {
        if (!waiting) return
        const timer = setInterval(() => look(), 3_000)
        return () => clearInterval(timer)
    }, [waiting])
    useEffect(() => {
        if (approved) tell()
    }, [approved])
    // The phone gets no expiry from the server here: waiting ends after fifteen
    // minutes, when an approval in Studio would have completed or been refused.
    const refuse = useEffectEvent(() =>
        say('service_refused_message', { service: serviceNames['google-drive'] })
    )
    useEffect(() => {
        if (left === undefined) return
        const waited = left
        const timer = setTimeout(() => {
            setLeft(current => (current === waited ? undefined : current))
            setProblem(current => (current === null ? refuse() : current))
        }, 15 * 60_000)
        return () => clearTimeout(timer)
    }, [left])
    async function open() {
        try {
            const studio =
                (await readSignInWays(connection!.serverUrl)).studioUrl ?? connection!.serverUrl
            await Linking.openURL(
                `${studio}/dashboard/projects/${encodeURIComponent(project.id)}/bots?service=google-drive`
            )
            setProblem(null)
            setLeft({ grant })
        } catch {
            showToast(t('pub_action_failed'))
        }
    }
    return (
        <View style={{ gap: 12 }}>
            {problem === null ? null : <Trouble>{problem}</Trouble>}
            {waiting ? (
                <Words>{say('drive_studio_message')}</Words>
            ) : children === undefined ? null : (
                <Words>{children}</Words>
            )}
            <ActionButton
                variant={quiet || waiting ? 'secondary' : 'primary'}
                label={label}
                onPress={() => void open()}
            />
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
                        .catch((caught: unknown) => {
                            // A flow the server no longer knows, or a definite refusal, ends
                            // the waiting. A network failure (no answer, timeout) or an
                            // unavailable answer (5xx) retries: the code still stands.
                            if (
                                caught instanceof MobileApiError &&
                                caught.status >= 400 &&
                                caught.status < 500 &&
                                caught.status !== 429
                            ) {
                                setCode(null)
                                setProblem(
                                    caught.code === 'not_found'
                                        ? say(studioKey('github_code_refused_message'))
                                        : serviceRefusal('github', caught, say)
                                )
                                return null
                            }
                            if (Date.now() >= code.expiresAt) {
                                setCode(null)
                                setProblem(say(studioKey('github_code_expired_message')))
                                return null
                            }
                            return Date.now() + 5_000
                        })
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
    onLook,
}: {
    readonly project: { readonly id: string; readonly name: string }
    readonly service: ServiceId
    readonly held: ServiceConnection
    readonly sources: readonly ProjectSource[]
    readonly busy: boolean
    readonly onAdd: (...items: readonly Readable[]) => void
    readonly onLook: () => void
}) {
    const { say, t, theme, locale, connection } = useApp()
    const [words, setWords] = useState('')
    const [found, setFound] = useState<readonly Readable[] | null>(null)
    const [nextPage, setNextPage] = useState<number | null>(null)
    const [nextCursor, setNextCursor] = useState<string | null>(null)
    const [shownCount, setShownCount] = useState(40)
    const [moreBusy, setMoreBusy] = useState(false)
    const [problem, setProblem] = useState<string | null>(null)
    const failedPage = useRef<number | null>(null)
    const github = service === 'github'
    const drive = service === 'google-drive'
    const slack = service === 'slack'
    const whole = github || drive || slack
    // GitHub pages are asked as they are needed; Notion pages by title, once the typing pauses.
    const asked = whole ? '' : words.trim()
    const shown = (found ?? []).filter(
        ({ name }) => !whole || name.toLowerCase().includes(words.trim().toLowerCase())
    )
    const look = useEffectEvent(async (current: () => boolean) => {
        try {
            if (github) {
                const first = await findGithubPage(connection!, project.id, held, 1)
                if (!current()) return
                failedPage.current = null
                setFound(first.items)
                setNextPage(first.nextPage)
                setNextCursor(null)
            } else if (drive) {
                const items = await findDriveFiles(connection!, project.id, held)
                if (!current()) return
                setFound(items)
                setNextPage(null)
                setNextCursor(null)
            } else if (slack) {
                const first = await findSlackPage(connection!, project.id, held)
                if (!current()) return
                setFound(first.items)
                setNextPage(null)
                setNextCursor(first.nextCursor)
            } else {
                const first = await findNotionPage(connection!, project.id, held, asked)
                if (!current()) return
                setFound(first.items)
                setNextPage(null)
                setNextCursor(first.nextCursor)
            }
            setShownCount(40)
            setProblem(null)
        } catch (caught) {
            if (current()) setProblem(serviceRefusal(service, caught, say))
        }
    })
    useEffect(() => {
        let over = false
        failedPage.current = null
        const timer = setTimeout(() => void look(() => !over), whole ? 0 : 400)
        return () => {
            over = true
            clearTimeout(timer)
        }
    }, [asked, held.id, held.expiresAt, whole])
    async function fetchNextPage() {
        if (moreBusy) return
        setMoreBusy(true)
        try {
            if (github && nextPage !== null) {
                const page = await findGithubPage(connection!, project.id, held, nextPage)
                failedPage.current = null
                setFound(current => [...(current ?? []), ...page.items])
                setNextPage(page.nextPage)
            } else if (slack && nextCursor !== null) {
                const page = await findSlackPage(connection!, project.id, held, nextCursor)
                setFound(current => [...(current ?? []), ...page.items])
                setNextCursor(page.nextCursor)
            } else if (!whole && nextCursor !== null) {
                const page = await findNotionPage(connection!, project.id, held, asked, nextCursor)
                setFound(current => [...(current ?? []), ...page.items])
                setNextCursor(page.nextCursor)
            }
            setProblem(null)
        } catch (caught) {
            if (github) failedPage.current = nextPage
            setProblem(serviceRefusal(service, caught, say))
        } finally {
            setMoreBusy(false)
        }
    }
    const loadNext = useEffectEvent(() => fetchNextPage())
    async function fetchSlackFirst() {
        try {
            const first = await findSlackPage(connection!, project.id, held)
            setFound(first.items)
            setNextPage(null)
            setNextCursor(first.nextCursor)
            setProblem(null)
        } catch (caught) {
            setProblem(serviceRefusal(service, caught, say))
        }
    }
    // A typed name may be on a GitHub page that was not asked yet: ask on, without
    // retrying on its own a page that just failed (the button still retries it).
    useEffect(() => {
        if (!github || words.trim() === '' || nextPage === null || found === null || moreBusy)
            return
        if (failedPage.current === nextPage || shown.length > 0) return
        void loadNext()
    }, [github, words, nextPage, found, moreBusy, shown.length])
    const hasMore = shown.length > shownCount || nextPage !== null || nextCursor !== null
    function more() {
        setShownCount(count => count + 40)
        if (shown.length <= shownCount) void fetchNextPage()
    }
    const label = say(github ? studioKey('github_find_label') : studioKey('notion_find_label'))
    const isHeld = (item: Readable) => {
        const source = sources.find(({ address }) =>
            slack ? address?.endsWith('/' + item.id) === true : same(address, item.address)
        )
        return source !== undefined && (source.connectionId != null || source.state !== 'failed')
    }
    const left = shown.filter(item => item.unreadable !== true && !isHeld(item))
    return (
        <View style={{ gap: 10 }}>
            {slack && found?.length === 0 ? null : (
                <Words muted small>
                    {github && found?.length === 0
                        ? say('github_no_repositories_message')
                        : say(
                              github
                                  ? studioKey('github_repositories_description')
                                  : drive
                                    ? studioKey('drive_files_description')
                                    : slack
                                      ? studioKey('slack_channels_description')
                                      : studioKey('notion_pages_description'),
                              {
                                  project: project.name,
                              }
                          )}
                </Words>
            )}
            {slack || (whole && (found?.length ?? 0) <= 8) ? null : (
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
            {shown.slice(0, shownCount).map(item => {
                const isRead = isHeld(item)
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
                            {item.gone === true ? say('drive_file_gone_label') : item.name}
                        </Text>
                        {slack && item.private === true ? (
                            <SolarIcon name="lock" size={15} color={theme.muted} />
                        ) : null}
                        {item.gone === true ? null : isRead || item.unreadable === true ? (
                            <Words muted small>
                                {isRead
                                    ? say(studioKey('service_added_label'))
                                    : item.tooLarge === true && item.size != null
                                      ? say(studioKey('drive_file_large_message'), {
                                            size: formatFileSize(item.size, locale),
                                            limit: formatFileSize(
                                                projectSourceLimits.maxFileBytes,
                                                locale
                                            ),
                                        })
                                      : say(studioKey('source_error_unsupported_message'))}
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
            {hasMore ? (
                <ActionButton
                    variant="ghost"
                    label={say('service_more_button')}
                    loading={moreBusy}
                    disabled={moreBusy}
                    onPress={more}
                />
            ) : null}
            {found !== null && shown.length === 0 && words.trim() !== '' && !hasMore ? (
                <Words muted small>
                    {say('search_empty')}
                </Words>
            ) : null}
            {slack ? (
                <View style={{ gap: 8 }}>
                    <Words>{say('slack_invite_message')}</Words>
                    <ActionButton
                        variant="ghost"
                        label={say('slack_look_again_button')}
                        loading={moreBusy}
                        disabled={moreBusy}
                        onPress={() => {
                            setFound(null)
                            void fetchSlackFirst()
                        }}
                    />
                </View>
            ) : null}
            {drive && left.length > 1 ? (
                <ActionButton
                    label={say('drive_add_all_button')}
                    disabled={busy}
                    onPress={() => onAdd(...left)}
                />
            ) : null}
            {drive ? (
                <InStudio
                    quiet
                    project={project}
                    held={held}
                    label={say('drive_choose_button')}
                    onLook={onLook}
                    onApproved={() => {}}
                />
            ) : null}
        </View>
    )
}
