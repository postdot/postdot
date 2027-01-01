import { Button } from '@postdot/ui/components/button'
import { Input } from '@postdot/ui/components/input'
import { cn } from '@postdot/ui/lib/utils'
import { useQuery } from '@tanstack/react-query'
import { useDeferredValue, useState } from 'react'

import {
    KeyForm,
    Outside,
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
import { useDashboardUserId } from '@/lib/dashboard-context'
import { botWords } from '@/lib/dots'
import { projectQueryKeys } from '@/lib/project-query-keys'
import type { ProjectSourceRow } from '@/lib/sources'
import { withFixedSpaces } from '@/lib/typography'
import * as m from '@/paraglide/messages.js'

const integrationsAddress = 'https://www.notion.so/profile/integrations'
const connectionsAddress = 'https://www.notion.so/my-connections'

/** The mark of Notion, from Simple Icons (CC0). */
export const NotionIcon = ({ className }: { readonly className?: string }) => (
    <svg viewBox="0 0 24 24" aria-hidden="true" className={cn('size-[18px] shrink-0', className)}>
        <path
            fill="currentColor"
            d="M4.459 4.208c.746.606 1.026.56 2.428.466l13.215-.793c.28 0 .047-.28-.046-.326L17.86 1.968c-.42-.326-.981-.7-2.055-.607L3.01 2.295c-.466.046-.56.28-.374.466zm.793 3.08v13.904c0 .747.373 1.027 1.214.98l14.523-.84c.841-.046.935-.56.935-1.167V6.354c0-.606-.233-.933-.748-.887l-15.177.887c-.56.047-.747.327-.747.933zm14.337.745c.093.42 0 .84-.42.888l-.7.14v10.264c-.608.327-1.168.514-1.635.514-.748 0-.935-.234-1.495-.933l-4.577-7.186v6.952L12.21 19s0 .84-1.168.84l-3.222.186c-.093-.186 0-.653.327-.746l.84-.233V9.854L7.822 9.76c-.094-.42.14-1.026.793-1.073l3.456-.233 4.764 7.279v-6.44l-1.215-.139c-.093-.514.28-.887.747-.933zM1.936 1.035l13.31-.98c1.634-.14 2.055-.047 3.082.7l4.249 2.986c.7.513.934.653.934 1.213v16.378c0 1.026-.373 1.634-1.68 1.726l-15.458.934c-.98.047-1.448-.093-1.962-.747l-3.129-4.06c-.56-.747-.793-1.306-.793-1.96V2.667c0-.839.374-1.54 1.447-1.632z"
        />
    </svg>
)

/** Connects Notion to the project, then finds the pages that may be read. */
export function NotionPanel({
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
            service="notion"
            icon={<NotionIcon />}
            manageAddress={connectionsAddress}
            sources={sources}
            onChanged={onChanged}
            connect={props => <NotionConnect {...props} />}
            choose={connection => (
                <NotionPages
                    key={connection.id}
                    connection={connection}
                    sources={sources}
                    onChanged={onChanged}
                />
            )}
        />
    )
}

export function NotionConnect({
    connectionId,
    onConnected,
}: {
    readonly connectionId: string | undefined
    readonly onConnected: () => Promise<unknown>
}) {
    const project = useServiceProject()
    const [withKey, setWithKey] = useState(false)
    /** The address of Notion the person was sent to, once it is opened. */
    const [address, setAddress] = useState<string | null>(null)
    const [pending, setPending] = useState(false)
    const [problem, setProblem] = useState<string | null>(null)
    // Notion answers in the other tab: this one sees the connection appear.
    const services = useServices(project.id, address !== null)
    const hosted = services.data?.notion.oauthAvailable === true && !withKey
    async function open() {
        setPending(true)
        setProblem(null)
        // Opened by the press itself: a browser stops a tab that comes later.
        const tab = window.open('', '_blank')
        try {
            const { authorizationUrl } = await api.startNotion(project.id, connectionId)
            setAddress(authorizationUrl)
            if (tab !== null) {
                tab.opener = null
                tab.location.href = authorizationUrl
            }
        } catch (error) {
            tab?.close()
            project.onRefused(error)
            setProblem(serviceRefusal('notion', error))
        } finally {
            setPending(false)
        }
    }
    return (
        <div className="space-y-4">
            <p className="text-[13px] text-muted-foreground">
                {connectionId === undefined
                    ? withFixedSpaces(
                          m.notion_connect_description({
                              bots: botWords().bots,
                              project: project.name,
                          })
                      )
                    : m.notion_reconnect_description()}
                {hosted ? ` ${withFixedSpaces(m.notion_access_note())}` : null}
            </p>
            {hosted ? (
                <div className="space-y-3">
                    {problem === null ? null : <Problem>{problem}</Problem>}
                    {address === null ? null : (
                        <p role="status" className="text-sm">
                            {m.notion_waiting_message()}
                        </p>
                    )}
                    <div className="flex flex-wrap gap-2">
                        {address === null ? (
                            <Button disabled={pending} onClick={() => void open()}>
                                {connectionId === undefined
                                    ? m.provider_connect_title({ provider: 'Notion' })
                                    : m.service_reconnect_button()}
                            </Button>
                        ) : (
                            <Outside href={address}>
                                {m.connect_open_again_button({ provider: 'Notion' })}
                            </Outside>
                        )}
                        <Button variant="ghost" onClick={() => setWithKey(true)}>
                            {m.notion_key_instead_button()}
                        </Button>
                    </div>
                </div>
            ) : (
                <Steps>
                    <Step number={1}>
                        <p>{withFixedSpaces(m.notion_key_create_message())}</p>
                        <Outside href={integrationsAddress}>{m.notion_key_create_button()}</Outside>
                    </Step>
                    <Step number={2}>
                        <p>{withFixedSpaces(m.notion_key_share_message())}</p>
                    </Step>
                    <Step number={3}>
                        <KeyForm
                            service="notion"
                            label={m.notion_key_label()}
                            placeholder="ntn_…"
                            reconnect={connectionId !== undefined}
                            onKey={async key => {
                                await api.connectNotionToken(project.id, key, connectionId)
                                await onConnected()
                            }}
                        />
                    </Step>
                </Steps>
            )}
        </div>
    )
}

/** Finds a page by its title; a press adds it, with the pages inside it. */
export function NotionPages({
    connection,
    sources,
    onChanged,
}: {
    readonly connection: ServiceConnection
    readonly sources: readonly ProjectSourceRow[]
    readonly onChanged: () => Promise<unknown>
}) {
    const project = useServiceProject()
    const mine = useDashboardUserId() === connection.connectedBy
    const [words, setWords] = useState('')
    const wanted = useDeferredValue(words.trim())
    const [adding, setAdding] = useState<string | null>(null)
    const [problem, setProblem] = useState<string | null>(null)
    const found = useQuery({
        queryKey: [...projectQueryKeys.services(project.id), connection.id, 'pages', wanted],
        // Notion allows a few searches a second: what is being typed waits.
        queryFn: async ({ signal }) => {
            await new Promise(resolve => setTimeout(resolve, 300))
            signal.throwIfAborted()
            return api.findNotionPages(project.id, connection.id, wanted)
        },
        enabled: mine && wanted !== '',
        placeholderData: before => before,
    })
    if (!mine)
        return (
            <p className="text-sm text-muted-foreground">
                {withFixedSpaces(m.notion_other_person_message())}
            </p>
        )
    async function add(pageId: string) {
        setAdding(pageId)
        setProblem(null)
        try {
            await api.addNotionSource(project.id, connection.id, pageId)
        } catch (error) {
            project.onRefused(error)
            setProblem(serviceRefusal('notion', error))
        } finally {
            await onChanged()
            setAdding(null)
        }
    }
    const pages = wanted === '' ? [] : (found.data?.pages ?? [])
    return (
        <div className="space-y-2">
            <p className="text-[13px] text-muted-foreground">
                {withFixedSpaces(m.notion_pages_description({ project: project.name }))}
            </p>
            <Input
                type="search"
                aria-label={m.notion_find_label()}
                placeholder={m.notion_find_label()}
                className="h-9"
                value={words}
                onChange={event => setWords(event.target.value)}
            />
            {problem === null ? null : <Problem>{problem}</Problem>}
            {found.isError ? (
                <Problem onRetry={() => void found.refetch()}>
                    {serviceRefusal('notion', found.error)}
                </Problem>
            ) : null}
            <ul className="-mx-4 max-h-80 overflow-y-auto" aria-busy={found.isFetching}>
                {pages.map(({ id, title, address }) => (
                    <li key={id} className="flex min-h-11 items-center gap-2 px-4 py-1">
                        <span className="min-w-0 truncate text-sm">
                            <bdi>{title}</bdi>
                        </span>
                        <span className="ms-auto shrink-0">
                            {sources.some(source => source.address === address) ? (
                                <span className="px-3 text-[13px] text-muted-foreground">
                                    {m.service_added_label()}
                                </span>
                            ) : (
                                <Button
                                    variant="secondary"
                                    size="sm"
                                    aria-label={`${m.common_add()}, ${title}`}
                                    disabled={adding !== null}
                                    onClick={() => void add(id)}>
                                    {m.common_add()}
                                </Button>
                            )}
                        </span>
                    </li>
                ))}
            </ul>
            {wanted !== '' && found.data?.pages.length === 0 && !found.isFetching ? (
                <p role="status" className="text-sm text-muted-foreground">
                    {m.search_empty()}
                </p>
            ) : null}
        </div>
    )
}
