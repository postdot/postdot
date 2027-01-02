import { serviceOfCard, serviceOfSource, type AssistantBlock, type BlockPlace } from '@postdot/core'
import { useEffect, useEffectEvent, useRef, useState, type ReactNode } from 'react'
import { Text, View } from 'react-native'

import { listChannels, listPublisherConnections } from '../../lib/api'
import { accountKind, addChannel } from '../../lib/channel-connect'
import { formatList } from '../../lib/list-format'
import { readSources, sourceState } from '../../lib/project-sources'
import { queryKeys } from '../../lib/query-cache'
import { readServices, repositoryAddress, serviceNames, type ServiceId } from '../../lib/services'
import { useApp } from '../../lib/state'
import { contentTextStyle } from '../../lib/text-direction'
import { fontFor } from '../../lib/theme'
import { useCachedQuery } from '../../lib/use-query'
import { providerLabel } from '../brand/provider-brand-marks'
import { ProviderLogo } from '../brand/ProviderLogo'
import { ConnectPanel } from '../channels/ConnectPanel'
import { SolarIcon } from '../Icon'
import { Sheet, Words } from '../methods/MethodParts'
import { ServiceMark } from '../project/SourceMark'
import { LoadingRow } from '../ui'
import { same, ServicePanel, Trouble } from './ServicePanel'

type Connect = Extract<AssistantBlock, { kind: 'connect' }>

interface CardProps {
    readonly block: Connect
    readonly place: BlockPlace
    readonly onDone: (said: string) => void
}

/**
 * Something to connect, in the conversation. What is typed goes from here to the route that keeps
 * it: no message and no model ever holds it.
 */
export function ConnectBlock({
    block,
    place,
    onConnected,
}: {
    readonly block: Connect
    readonly place: BlockPlace
    /** Tells the conversation, where nobody else does; absent while it cannot hear. */
    readonly onConnected?: ((said: string) => void) | undefined
}) {
    const [news, setNews] = useState<string | null>(null)
    const tell = useEffectEvent((said: string) => {
        setNews(null)
        onConnected?.(said)
    })
    const hears = onConnected !== undefined
    useEffect(() => {
        if (news !== null && hears) tell(news)
    }, [news, hears])
    const props = { block, place, onDone: setNews }
    const service = serviceOfCard(block.what)
    return service !== undefined ? (
        <ServiceCard {...props} service={service} />
    ) : (
        <AccountCard {...props} />
    )
}

function Frame({
    mark,
    title,
    about,
    scope,
    children,
}: {
    readonly mark: ReactNode
    readonly title: string
    readonly about?: string | undefined
    /** Who will read it. */
    readonly scope?: string
    readonly children: ReactNode
}) {
    const { theme, locale } = useApp()
    return (
        <Sheet>
            <View
                style={{
                    flexDirection: 'row',
                    alignItems: 'flex-start',
                    gap: 10,
                    paddingBottom: 6,
                }}>
                {mark}
                <View style={{ flex: 1 }}>
                    <Text
                        style={{
                            color: theme.ink,
                            fontFamily: fontFor(600, locale),
                            fontSize: 16,
                            lineHeight: 22,
                        }}>
                        {title}
                    </Text>
                    {about === undefined ? null : (
                        <Text
                            numberOfLines={1}
                            style={{
                                color: theme.muted,
                                fontFamily: fontFor(400, locale),
                                fontSize: 14,
                                lineHeight: 20,
                                ...contentTextStyle(about),
                            }}>
                            {about}
                        </Text>
                    )}
                    {scope === undefined ? null : (
                        <Words muted small>
                            {scope}
                        </Words>
                    )}
                </View>
            </View>
            {children}
        </Sheet>
    )
}

function Done({ name, children }: { readonly name: string; readonly children?: ReactNode }) {
    const { say, theme } = useApp()
    return (
        <View accessibilityLiveRegion="polite" style={{ flexDirection: 'row', gap: 10 }}>
            <View style={{ paddingTop: 2 }}>
                <SolarIcon name="check" size={18} color={theme.accent} />
            </View>
            <View style={{ flex: 1, gap: 2 }}>
                <Words>{say('connect_done_message', { name })}</Words>
                {children}
            </View>
        </View>
    )
}

function ServiceCard({
    block: { projectId, projectName, about, askedAt },
    service,
    place,
    onDone,
}: CardProps & { readonly service: ServiceId }) {
    const { say, t, theme, locale, connection } = useApp()
    const query = useCachedQuery(
        connection === null ? null : queryKeys.projectSources(projectId),
        async signal =>
            (connection === null ? null : await readSources(connection, projectId, signal)) ?? {
                sources: [],
                canManage: false,
            }
    )
    const { refresh } = query
    const services = useCachedQuery(
        connection === null ? null : queryKeys.projectServices(projectId),
        async () => (connection === null ? null : readServices(connection, projectId))
    )
    /** Something was added on this card: the news is told once it is read. */
    const here = useRef(false)
    const sources = query.data?.sources ?? []
    const held = services.data?.connections.find(row => row.service === service)
    const given = sources.filter(
        source =>
            source.connectionId != null &&
            source.connectionId === held?.id &&
            (about === undefined
                ? source.createdAt >= askedAt && serviceOfSource(source) === service
                : same(source.address, repositoryAddress(about)))
    )
    const reading = given.some(({ state }) => state === 'reading')
    const failed = given.some(({ state }) => state === 'failed')
    const names = formatList(
        locale,
        given.map(({ name }) => name)
    )
    useEffect(() => {
        if (!reading) return
        const timer = setInterval(() => void refresh(), 3_000)
        return () => clearInterval(timer)
    }, [reading, refresh])
    const tell = useEffectEvent(() => {
        if (!here.current) return
        here.current = false
        onDone(say('connect_done_message', { name: `${serviceNames[service]} (${names})` }))
    })
    // A failed first read is not usable either, so it never earns the done message.
    const read =
        given.length > 0 && given.every(({ state }) => state === 'ready' || state === 'partly_read')
    useEffect(() => {
        if (read) tell()
    }, [read])
    if (place.again && given.length === 0) return null
    return (
        <Frame
            mark={<ServiceMark service={service} color={theme.ink} />}
            title={serviceNames[service]}
            about={about}
            scope={say('service_scope_label', { project: projectName })}>
            {query.data === undefined ||
            (services.data === undefined && services.error === null) ? (
                query.error === null ? (
                    <LoadingRow label={t('common_loading')} />
                ) : (
                    <Trouble onRetry={() => void refresh()}>{say('common_error_title')}</Trouble>
                )
            ) : given.length > 0 && failed ? (
                <View style={{ gap: 2 }}>
                    {given.map(source => {
                        const { problem, text } = sourceState(
                            source,
                            say,
                            locale,
                            Intl.DateTimeFormat().resolvedOptions().timeZone
                        )
                        return (
                            <Words key={source.id} muted small>
                                {problem === null ? text : `${problem} ${text}`}
                            </Words>
                        )
                    })}
                </View>
            ) : given.length > 0 ? (
                <Done name={names}>
                    {given.map(source => {
                        const { problem, text } = sourceState(
                            source,
                            say,
                            locale,
                            Intl.DateTimeFormat().resolvedOptions().timeZone
                        )
                        return (
                            <Words key={source.id} muted small>
                                {problem === null ? text : `${problem} ${text}`}
                            </Words>
                        )
                    })}
                </Done>
            ) : (
                <ServicePanel
                    project={{ id: projectId, name: projectName }}
                    service={service}
                    sources={sources}
                    about={about}
                    onGiven={() => {
                        here.current = true
                        void refresh()
                    }}
                />
            )}
        </Frame>
    )
}

/** An account that posts: with a key typed here, or approved on the page of the network. */
function AccountCard({
    block: { projectId, what: network, channelId, account, askedAt },
    place,
    onDone,
}: CardProps) {
    const { say, t, client } = useApp()
    const label = providerLabel(network) ?? network
    const query = useCachedQuery(
        client === null ? null : `${queryKeys.project(projectId)}connect`,
        async () => {
            if (client === null) return null
            const [channels, connections] = await Promise.all([
                listChannels(client, projectId),
                listPublisherConnections(client, projectId),
            ])
            return { channels, connections }
        }
    )
    const { data } = query
    const ofNetwork = (data?.channels ?? []).filter(channel => {
        const kind = accountKind(channel as Parameters<typeof accountKind>[0])
        return channel.state === 'active' && kind?.kind === 'network' && kind.network === network
    })
    const active = (id: string) =>
        data?.connections.find(row => row.channelId === id && row.state === 'active')
    const done = ofNetwork
        .filter(({ id }) => id === channelId || (active(id)?.createdAt ?? 0) >= askedAt)
        .map(({ id }) => active(id))
        .find(row => row !== undefined)
    if (place.again && done === undefined) return null
    return (
        <Frame mark={<ProviderLogo profileId={network} size={22} />} title={label}>
            {data == null ? (
                query.error === null ? (
                    <LoadingRow label={t('common_loading')} />
                ) : (
                    <Trouble onRetry={() => void query.refresh()}>
                        {say('common_error_title')}
                    </Trouble>
                )
            ) : done !== undefined ? (
                <Done name={done.destination?.name ?? done.externalAccountName ?? label} />
            ) : (
                <>
                    <ConnectPanel
                        project={projectId}
                        network={network}
                        account={account}
                        channelId={channelId ?? ofNetwork.find(({ id }) => !active(id))?.id ?? null}
                        onPrepare={async () =>
                            (
                                await addChannel(client!, projectId, {
                                    name: label,
                                    profile: network,
                                    byHand: false,
                                })
                            ).id
                        }
                        onConnected={() => {
                            void query.refresh()
                            onDone(say('connect_done_message', { name: label }))
                        }}
                    />
                </>
            )}
        </Frame>
    )
}
