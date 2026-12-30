import { optInNetwork, optInNetworks, pageAutonomies } from '@postdot/core/page-actions'
import { Button } from '@postdot/ui/components/button'
import {
    DropdownMenu,
    DropdownMenuCheckboxItem,
    DropdownMenuContent,
    DropdownMenuGroup,
    DropdownMenuItem,
    DropdownMenuLabel,
    DropdownMenuRadioGroup,
    DropdownMenuRadioItem,
    DropdownMenuSeparator,
    DropdownMenuTrigger,
} from '@postdot/ui/components/dropdown-menu'
import { IconButton } from '@postdot/ui/components/icon-button'
import { MenuDotsIcon } from '@solar-icons/react/linear/menu-dots'
import type { ReactNode } from 'react'

import {
    disconnect,
    elsewhereKey,
    lentTabKey,
    pausedKey,
    permissionFor,
    settingsKey,
    type Connection,
} from '../connection'
import {
    frontKey,
    problemKey,
    resumeWorking,
    stopWorking,
    type FrontPage,
    type LendingProblem,
    type LentTab,
} from '../lent-tab'
import { changeSettings, defaultSettings, everySite, type Settings } from '../settings'
import { say } from '../words'
import { useKept } from './kept'

const networkNames = { x: 'X', linkedin: 'LinkedIn' } as const
const autonomyWords = {
    all: 'autonomy_all',
    sending: 'autonomy_sending',
    each: 'autonomy_each',
} as const
const levelNames = { all: 'level_all', sending: 'level_sending', each: 'level_each' } as const

/** Asks the browser for a site during the press itself, and keeps it when it says yes. */
async function allowSite(front: FrontPage, settings: Settings) {
    const { origin } = new URL(front.address)
    if (!(await chrome.permissions.request(permissionFor(origin)))) return
    if (settings.sites !== 'all') await changeSettings({ sites: [...settings.sites, origin] })
}

/**
 * Above Studio, and out of its reach: on which page the Assistant works, how far it goes by itself,
 * and the way to stop it. Nothing here has to be pressed for it to work.
 */
export function WorkBar({
    connection,
    windowId,
    onWorkHere,
}: {
    readonly connection: Connection
    readonly windowId: number
    /** Brings the Assistant from another browser to this one. */
    readonly onWorkHere: () => void
}) {
    const loan = useKept<LentTab>(lentTabKey)
    const front = useKept<FrontPage>(frontKey(windowId))
    const paused = useKept<boolean>(pausedKey)
    const elsewhere = useKept<boolean>(elsewhereKey)
    const problem = useKept<LendingProblem>(problemKey)
    const stored = useKept<Settings>(settingsKey, 'local')
    if ([loan, front, paused, elsewhere, problem, stored].includes(undefined)) return null
    const settings = { ...defaultSettings, ...stored }

    const dot = (color: string) => (
        <span aria-hidden="true" className={`size-2 shrink-0 rounded-full ${color}`} />
    )
    const name = (host: string, spoken: string) => (
        <>
            <bdi aria-hidden="true" className="min-w-0 flex-1 truncate font-medium">
                {host}
            </bdi>
            <span className="sr-only">{spoken}</span>
        </>
    )
    const text = (words: string) => (
        <span className="min-w-0 flex-1 py-1 text-muted-foreground">{words}</span>
    )
    const bar = (content: ReactNode, below?: ReactNode) => (
        <section role="status" className="shrink-0 bg-surface-inset px-3 py-1">
            <div className="flex min-h-7 items-center gap-2 text-sm">
                {content}
                <WorkMenu connection={connection} settings={settings} />
            </div>
            {below}
        </section>
    )

    if (paused)
        return bar(
            <>
                {dot('bg-muted-foreground/50')}
                {text(say('paused'))}
                <Button size="sm" onClick={() => void resumeWorking()}>
                    {say('resume')}
                </Button>
            </>
        )
    if (elsewhere)
        return bar(
            <>
                {text(say('elsewhere'))}
                <Button size="sm" onClick={onWorkHere}>
                    {say('work_here')}
                </Button>
            </>
        )
    const stop = (
        <Button size="sm" variant="secondary" onClick={() => void stopWorking()}>
            {say('lent_stop')}
        </Button>
    )
    if (problem) return bar(<>{text(say(problem))}</>)
    if (loan?.working)
        return bar(
            <>
                {dot('animate-pulse bg-state-published motion-reduce:animate-none')}
                <span className="min-w-0 flex-1 truncate font-medium">
                    {loan.origin === null
                        ? say('working')
                        : say('working_on', new URL(loan.origin).host)}
                </span>
                <Button size="sm" onClick={() => void stopWorking()}>
                    {say('lent_stop')}
                </Button>
            </>
        )
    if (!front || front.closed === 'nothing') return bar(text(say('work_none')))
    const { host, closed } = front
    if (closed === null)
        return bar(
            <>
                {dot('bg-state-published')}
                {name(host, say('lent_title', host))}
                {stop}
            </>
        )
    if (closed === 'postdot') return bar(text(say('work_refused', host)))
    const network = optInNetwork(front.address)
    if (closed === 'network' && network !== null)
        return bar(
            text(say('network_warning', networkNames[network])),
            <Button
                size="sm"
                className="mb-1 w-full"
                onClick={() => {
                    void allowSite(front, settings)
                    void changeSettings({ networks: [...settings.networks, network] })
                }}>
                {say('network_allow', networkNames[network])}
            </Button>
        )
    if (closed === 'permission' && (settings.sites === 'all' || front.address === ''))
        return bar(
            <>
                {text(say('permission_missing'))}
                <Button
                    size="sm"
                    onClick={() =>
                        void chrome.permissions.request(
                            settings.sites === 'all' ? everySite : { permissions: ['tabs'] }
                        )
                    }>
                    {say('allow')}
                </Button>
            </>
        )
    return bar(
        <>
            {dot('bg-muted-foreground/50')}
            {name(host, say('work_refused', host))}
            <Button size="sm" onClick={() => void allowSite(front, settings)}>
                {say('site_allow')}
            </Button>
        </>
    )
}

function WorkMenu({
    connection,
    settings,
}: {
    readonly connection: Connection
    readonly settings: Settings
}) {
    return (
        <DropdownMenu>
            <DropdownMenuTrigger
                render={
                    <IconButton
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        className="-me-1.5 shrink-0"
                        label={say('menu')}
                    />
                }>
                <MenuDotsIcon />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-max max-w-[calc(100vw-1rem)]">
                <DropdownMenuRadioGroup
                    value={settings.autonomy}
                    onValueChange={value => {
                        const autonomy = pageAutonomies.find(level => level === value)
                        if (autonomy !== undefined) void changeSettings({ autonomy })
                    }}>
                    <DropdownMenuLabel>{say('autonomy_title')}</DropdownMenuLabel>
                    {pageAutonomies.map(level => (
                        <DropdownMenuRadioItem key={level} value={level}>
                            <span>
                                {say(levelNames[level])}
                                <span className="block text-xs text-muted-foreground">
                                    {say(autonomyWords[level])}
                                </span>
                            </span>
                        </DropdownMenuRadioItem>
                    ))}
                </DropdownMenuRadioGroup>
                <DropdownMenuSeparator />
                <DropdownMenuRadioGroup
                    value={settings.sites === 'all' ? 'all' : 'chosen'}
                    onValueChange={value => {
                        if (value === 'all') void chrome.permissions.request(everySite)
                        void changeSettings({ sites: value === 'all' ? 'all' : [] })
                    }}>
                    <DropdownMenuLabel>{say('sites_title')}</DropdownMenuLabel>
                    <DropdownMenuRadioItem value="all">{say('sites_all')}</DropdownMenuRadioItem>
                    <DropdownMenuRadioItem value="chosen">
                        {say('sites_chosen')}
                    </DropdownMenuRadioItem>
                </DropdownMenuRadioGroup>
                {settings.networks.length === 0 ? null : (
                    <DropdownMenuGroup>
                        {optInNetworks
                            .filter(network => settings.networks.includes(network))
                            .map(network => (
                                <DropdownMenuCheckboxItem
                                    key={network}
                                    checked
                                    onCheckedChange={() =>
                                        void changeSettings({
                                            networks: settings.networks.filter(
                                                other => other !== network
                                            ),
                                        })
                                    }>
                                    {networkNames[network]}
                                </DropdownMenuCheckboxItem>
                            ))}
                    </DropdownMenuGroup>
                )}
                <DropdownMenuSeparator />
                <DropdownMenuItem
                    onClick={() =>
                        void chrome.tabs.create({ url: `${connection.studio}/dashboard` })
                    }>
                    {say('open_in_postdot')}
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => void disconnect()}>
                    {say('disconnect')}
                </DropdownMenuItem>
            </DropdownMenuContent>
        </DropdownMenu>
    )
}
