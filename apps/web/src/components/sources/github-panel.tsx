import githubIcon from '@iconify-icons/simple-icons/github'
import { Icon } from '@iconify/react'
import { Button, buttonVariants } from '@postdot/ui/components/button'
import { Input } from '@postdot/ui/components/input'
import { ArrowRightUpIcon } from '@solar-icons/react/linear/arrow-right-up'
import { useInfiniteQuery } from '@tanstack/react-query'
import { useEffect, useEffectEvent, useState } from 'react'

import {
    KeyForm,
    Outside,
    PrivateMark,
    Problem,
    ServicePanel,
    serviceRefusal,
    Step,
    Steps,
    useServiceProject,
    useServices,
    type ServiceConnection,
} from '@/components/sources/service-parts'
import { api } from '@/lib/api'
import { copyToClipboard } from '@/lib/clipboard'
import { botWords } from '@/lib/dots'
import { projectQueryKeys } from '@/lib/project-query-keys'
import type { ProjectSourceRow } from '@/lib/sources'
import { withFixedSpaces } from '@/lib/typography'
import * as m from '@/paraglide/messages.js'

/** The page of GitHub that makes a key, filled in: reading only, for as long as GitHub allows. */
const newKeyAddress =
    'https://github.com/settings/personal-access-tokens/new?' +
    new URLSearchParams({
        name: 'Postdot',
        contents: 'read',
        issues: 'read',
        expires_in: '366',
    }).toString()
const grantsAddress = 'https://github.com/settings/personal-access-tokens'

const refusal = (error: unknown) => serviceRefusal('github', error)

export const GitHubIcon = () => (
    <Icon icon={githubIcon} aria-hidden="true" className="size-[18px] shrink-0" />
)

/** Connects GitHub to the project, then shows the repositories that may be read. */
export function GitHubPanel({
    sources,
    onChanged,
    ...panel
}: {
    readonly sources: readonly ProjectSourceRow[]
    readonly reconnect: string | undefined
    readonly onChanged: () => Promise<unknown>
    readonly onClose: () => void
}) {
    return (
        <ServicePanel
            {...panel}
            service="github"
            icon={<GitHubIcon />}
            manageAddress={grantsAddress}
            sources={sources}
            onChanged={onChanged}
            connect={props => <GitHubConnect {...props} />}
            choose={connection => (
                <Repositories
                    key={connection.id}
                    connection={connection}
                    sources={sources}
                    onChanged={onChanged}
                />
            )}
        />
    )
}

export function GitHubConnect({
    connectionId,
    onConnected,
}: {
    readonly connectionId: string | undefined
    readonly onConnected: () => Promise<unknown>
}) {
    const project = useServiceProject()
    const services = useServices(project.id)
    const [withKey, setWithKey] = useState(false)
    return (
        <div className="space-y-4">
            <p className="text-[13px] text-muted-foreground">
                {connectionId === undefined
                    ? withFixedSpaces(
                          m.github_connect_description({
                              bots: botWords().bots,
                              project: project.name,
                          })
                      )
                    : m.github_reconnect_description()}
            </p>
            {services.data?.github.deviceAvailable === true && !withKey ? (
                <WithCode
                    connectionId={connectionId}
                    onConnected={onConnected}
                    onKey={() => setWithKey(true)}
                />
            ) : (
                <Steps>
                    <Step number={1}>
                        <p>{withFixedSpaces(m.github_key_create_message())}</p>
                        <Outside href={newKeyAddress}>{m.github_key_create_button()}</Outside>
                    </Step>
                    <Step number={2}>
                        <KeyForm
                            service="github"
                            label={m.service_key_label()}
                            placeholder="github_pat_…"
                            reconnect={connectionId !== undefined}
                            onKey={async key => {
                                await api.connectGitHubToken(project.id, key, connectionId)
                                await onConnected()
                            }}
                        />
                    </Step>
                </Steps>
            )}
        </div>
    )
}

type DeviceFlow = Awaited<ReturnType<(typeof api)['startGitHubDevice']>>

/** A short code typed on GitHub, when an administrator prepared the application. */
function WithCode({
    connectionId,
    onConnected,
    onKey,
}: {
    readonly connectionId: string | undefined
    readonly onConnected: () => Promise<unknown>
    readonly onKey: () => void
}) {
    const project = useServiceProject()
    const [flow, setFlow] = useState<DeviceFlow | null>(null)
    const [problem, setProblem] = useState<string | null>(null)
    const [pending, setPending] = useState(false)
    async function start() {
        setPending(true)
        setProblem(null)
        try {
            setFlow(await api.startGitHubDevice(project.id, connectionId))
        } catch (error) {
            project.onRefused(error)
            setProblem(refusal(error))
        } finally {
            setPending(false)
        }
    }
    const check = useEffectEvent(async (current: DeviceFlow): Promise<number | null> => {
        const answer = await api.pollGitHubDevice(project.id, current.flowId, false)
        if (answer.state === 'pending' || answer.state === 'slow_down')
            return answer.nextPollAt ?? Date.now() + 5_000
        if (answer.state === 'done') await onConnected()
        else
            setProblem(
                answer.state === 'expired'
                    ? m.github_code_expired_message()
                    : m.github_code_refused_message()
            )
        setFlow(null)
        return null
    })
    useEffect(() => {
        if (flow === null) return
        let timer: ReturnType<typeof setTimeout> | undefined
        let over = false
        const wait = (until: number) => {
            timer = setTimeout(
                () =>
                    void check(flow)
                        // The network blinked: the code still stands.
                        .catch(() => (Date.now() < flow.expiresAt ? Date.now() + 5_000 : null))
                        .then(next => {
                            if (!over && next !== null) wait(next)
                        }),
                Math.max(1_000, until - Date.now())
            )
        }
        wait(flow.nextPollAt)
        return () => {
            over = true
            clearTimeout(timer)
        }
    }, [flow])
    if (flow === null)
        return (
            <div className="space-y-3">
                {problem === null ? null : <Problem>{problem}</Problem>}
                <div className="flex flex-wrap gap-2">
                    <Button disabled={pending} onClick={() => void start()}>
                        {connectionId === undefined
                            ? m.provider_connect_title({ provider: 'GitHub' })
                            : m.service_reconnect_button()}
                    </Button>
                    <Button variant="ghost" onClick={onKey}>
                        {m.github_key_instead_button()}
                    </Button>
                </div>
            </div>
        )
    return (
        <div className="space-y-3">
            <p className="text-sm">{m.github_code_message()}</p>
            <p dir="ltr" className="font-mono text-2xl font-semibold tracking-wider select-all">
                {flow.userCode}
            </p>
            <div className="flex flex-wrap gap-2">
                <a
                    href={flow.verificationUri}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={buttonVariants()}
                    onClick={() => void copyToClipboard(flow.userCode)}>
                    {m.github_code_open_button()}
                    <ArrowRightUpIcon aria-hidden="true" className="rtl:-scale-x-100" />
                </a>
                <Button
                    variant="ghost"
                    onClick={() => {
                        void api.pollGitHubDevice(project.id, flow.flowId, true).catch(() => {})
                        setFlow(null)
                    }}>
                    {m.common_cancel()}
                </Button>
            </div>
            <p role="status" className="text-[13px] text-muted-foreground">
                {m.github_code_waiting_message()}
            </p>
        </div>
    )
}

/** What the connection can read; a press adds a repository to what the project reads. */
export function Repositories({
    connection,
    sources,
    onChanged,
}: {
    readonly connection: ServiceConnection
    readonly sources: readonly ProjectSourceRow[]
    readonly onChanged: () => Promise<unknown>
}) {
    const project = useServiceProject()
    const [words, setWords] = useState('')
    const [adding, setAdding] = useState<string | null>(null)
    const [problem, setProblem] = useState<string | null>(null)
    const list = useInfiniteQuery({
        queryKey: [...projectQueryKeys.services(project.id), connection.id, connection.expiresAt],
        initialPageParam: 1,
        queryFn: ({ pageParam }) =>
            api.listGitHubRepositories(project.id, connection.id, pageParam),
        getNextPageParam: page => page.nextPage ?? undefined,
    })
    const { hasNextPage, isFetchingNextPage, fetchNextPage } = list
    // A name typed here may be on a page that was not read yet.
    useEffect(() => {
        if (words.trim() !== '' && hasNextPage && !isFetchingNextPage) void fetchNextPage()
    }, [words, hasNextPage, isFetchingNextPage, fetchNextPage])
    const all = (list.data?.pages ?? []).flatMap(page => page.repositories)
    const shown = all.filter(({ name }) => name.toLowerCase().includes(words.trim().toLowerCase()))
    const sourceOf = (name: string) =>
        sources.find(
            ({ address }) => address?.toLowerCase() === `https://github.com/${name}`.toLowerCase()
        )
    async function add(name: string) {
        setAdding(name)
        setProblem(null)
        try {
            // Added before as a public one, it could not be read: the connection takes its place.
            const before = sourceOf(name)
            if (before !== undefined) await api.deleteProjectSource(project.id, before.id)
            await api.addGitHubSource(project.id, connection.id, name)
        } catch (error) {
            project.onRefused(error)
            setProblem(refusal(error))
        } finally {
            await onChanged()
            setAdding(null)
        }
    }
    if (list.isPending)
        return (
            <p role="status" className="text-sm text-muted-foreground">
                {m.common_loading()}
            </p>
        )
    if (list.isError)
        return <Problem onRetry={() => void list.refetch()}>{refusal(list.error)}</Problem>
    return (
        <div className="space-y-2">
            <p className="text-[13px] text-muted-foreground">
                {withFixedSpaces(
                    all.length === 0
                        ? m.github_no_repositories_message()
                        : m.github_repositories_description({ project: project.name })
                )}
            </p>
            {all.length > 8 ? (
                <Input
                    type="search"
                    aria-label={m.github_find_label()}
                    placeholder={m.github_find_label()}
                    className="h-9"
                    value={words}
                    onChange={event => setWords(event.target.value)}
                />
            ) : null}
            {problem === null ? null : <Problem>{problem}</Problem>}
            <ul className="-mx-4 max-h-80 overflow-y-auto">
                {shown.map(({ name, private: closed }) => {
                    const source = sourceOf(name)
                    const isRead =
                        source !== undefined &&
                        (source.connectionId !== null || source.state !== 'failed')
                    return (
                        <li key={name} className="flex min-h-11 items-center gap-2 px-4 py-1">
                            <span className="min-w-0 truncate text-sm">
                                <bdi dir="ltr">{name}</bdi>
                            </span>
                            {closed ? <PrivateMark /> : null}
                            <span className="ms-auto shrink-0">
                                {isRead ? (
                                    <span className="px-3 text-[13px] text-muted-foreground">
                                        {m.service_added_label()}
                                    </span>
                                ) : (
                                    <Button
                                        variant="secondary"
                                        size="sm"
                                        aria-label={`${m.common_add()}, ${name}`}
                                        disabled={adding !== null}
                                        onClick={() => void add(name)}>
                                        {m.common_add()}
                                    </Button>
                                )}
                            </span>
                        </li>
                    )
                })}
            </ul>
            {shown.length === 0 && all.length > 0 && !hasNextPage ? (
                <p role="status" className="text-sm text-muted-foreground">
                    {m.search_empty()}
                </p>
            ) : null}
            {hasNextPage && words.trim() === '' ? (
                <Button
                    variant="ghost"
                    size="sm"
                    disabled={isFetchingNextPage}
                    onClick={() => void fetchNextPage()}>
                    {m.service_more_button()}
                </Button>
            ) : null}
        </div>
    )
}
