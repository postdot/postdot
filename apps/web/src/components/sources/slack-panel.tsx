import slackIcon from '@iconify-icons/simple-icons/slack'
import { Icon } from '@iconify/react'
import { Button } from '@postdot/ui/components/button'
import { useInfiniteQuery } from '@tanstack/react-query'
import { useState } from 'react'

import {
    KeyForm,
    MakeKey,
    PrivateMark,
    Problem,
    ServicePanel,
    serviceRefusal,
    useServiceProject,
    useServices,
    type ServiceConnection,
} from '@/components/sources/service-parts'
import { api } from '@/lib/api'
import { projectQueryKeys } from '@/lib/project-query-keys'
import type { ProjectSourceRow } from '@/lib/sources'
import { withFixedSpaces } from '@/lib/typography'
import * as m from '@/paraglide/messages.js'

const refusal = (error: unknown) => serviceRefusal('slack', error)

export const SlackIcon = ({ className = 'size-[18px]' }: { readonly className?: string }) => (
    <Icon icon={slackIcon} aria-hidden="true" className={`shrink-0 ${className}`} />
)

/** Connects Slack to the project, then shows the channels that may be read. */
export function SlackPanel({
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
            service="slack"
            icon={<SlackIcon />}
            manageAddress="https://api.slack.com/apps"
            sources={sources}
            onChanged={onChanged}
            connect={props => <SlackConnect {...props} />}
            choose={connection => (
                <SlackChannels
                    key={connection.id}
                    connection={connection}
                    sources={sources}
                    onChanged={onChanged}
                />
            )}
        />
    )
}

export function SlackConnect({
    connectionId,
    onConnected,
}: {
    readonly connectionId: string | undefined
    readonly onConnected: () => Promise<unknown>
}) {
    const project = useServiceProject()
    const services = useServices(project.id)
    return (
        <div className="space-y-3">
            {connectionId === undefined ? null : (
                <p className="text-sm">{m.slack_reconnect_description()}</p>
            )}
            <MakeKey
                href={services.data?.slack.createUrl ?? 'https://api.slack.com/apps'}
                label={m.slack_create_button()}>
                {withFixedSpaces(m.slack_create_message())}
            </MakeKey>
            <KeyForm
                service="slack"
                reconnect={connectionId !== undefined}
                onKey={async key => {
                    await api.connectSlackToken(project.id, key, connectionId)
                    await onConnected()
                }}
            />
        </div>
    )
}

/** The channels the bot was invited to; a press adds one to what the project reads. */
export function SlackChannels({
    connection,
    sources,
    onChanged,
}: {
    readonly connection: ServiceConnection
    readonly sources: readonly ProjectSourceRow[]
    readonly onChanged: () => Promise<unknown>
}) {
    const project = useServiceProject()
    const [adding, setAdding] = useState<string | null>(null)
    const [problem, setProblem] = useState<string | null>(null)
    const list = useInfiniteQuery({
        queryKey: [...projectQueryKeys.services(project.id), connection.id, 'channels'],
        initialPageParam: undefined as string | undefined,
        queryFn: ({ pageParam }) => api.listSlackChannels(project.id, connection.id, pageParam),
        getNextPageParam: page => page.nextCursor ?? undefined,
    })
    const channels = list.data?.pages.flatMap(page => page.channels) ?? []
    const sourceOf = (id: string) =>
        sources.find(({ address }) => address?.endsWith('/' + id) === true)
    async function add(id: string) {
        setAdding(id)
        setProblem(null)
        try {
            await api.addSlackSource(project.id, connection.id, id)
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
            {channels.length === 0 ? null : (
                <p className="text-[13px] text-muted-foreground">
                    {withFixedSpaces(m.slack_channels_description({ project: project.name }))}
                </p>
            )}
            {problem === null ? null : <Problem>{problem}</Problem>}
            <ul className="-mx-4 max-h-80 overflow-y-auto">
                {channels.map(({ id, name, private: closed }) => {
                    const source = sourceOf(id)
                    const isRead =
                        source !== undefined &&
                        (source.connectionId !== null || source.state !== 'failed')
                    return (
                        <li key={id} className="flex min-h-11 items-center gap-2 px-4 py-1">
                            <span className="min-w-0 truncate text-sm">
                                <bdi dir="ltr">#{name}</bdi>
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
                                        aria-label={`${m.common_add()}, #${name}`}
                                        disabled={adding !== null}
                                        onClick={() => void add(id)}>
                                        {m.common_add()}
                                    </Button>
                                )}
                            </span>
                        </li>
                    )
                })}
            </ul>
            {list.hasNextPage ? (
                <Button
                    variant="ghost"
                    size="sm"
                    disabled={list.isFetchingNextPage}
                    onClick={() => void list.fetchNextPage()}>
                    {m.service_more_button()}
                </Button>
            ) : null}
            <div className="space-y-1 pt-1">
                <p className="text-sm">{m.slack_invite_message()}</p>
                <Button
                    variant="ghost"
                    size="sm"
                    disabled={list.isFetching}
                    onClick={() => void list.refetch()}>
                    {m.slack_look_again_button()}
                </Button>
            </div>
        </div>
    )
}
