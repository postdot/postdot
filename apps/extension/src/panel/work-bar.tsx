import { Button } from '@postdot/ui/components/button'
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuTrigger,
} from '@postdot/ui/components/dropdown-menu'
import { IconButton } from '@postdot/ui/components/icon-button'
import { MenuDotsIcon } from '@solar-icons/react/linear/menu-dots'
import { useEffect, useEffectEvent, useRef, useState, type ReactNode } from 'react'

import { webAddress } from '../capture'
import { disconnect, lentTabKey, sitesKey, type Connection } from '../connection'
import {
    allowSite,
    cannotLend,
    isAllowedSite,
    LendingError,
    lendTab,
    pressedTabKey,
    takeBack,
    type LendingProblem,
    type LentTab,
    type PressedTab,
} from '../lent-tab'
import { say } from '../words'
import { useKept } from './kept'

const hostOf = (address: string) => (webAddress(address) === '' ? '' : new URL(address).host)

/** The tab in front in this window. The browser gives its number, not what it shows. */
function useFrontTab(windowId: number): number | undefined {
    const [front, setFront] = useState<number>()
    useEffect(() => {
        void chrome.tabs.query({ active: true, windowId }).then(([tab]) => setFront(tab?.id))
        const follow = (tab: chrome.tabs.OnActivatedInfo) => {
            if (tab.windowId === windowId) setFront(tab.tabId)
        }
        chrome.tabs.onActivated.addListener(follow)
        return () => chrome.tabs.onActivated.removeListener(follow)
    }, [windowId])
    return front
}

/**
 * Above Studio, and out of its reach: on which page the Assistant may work, who decides it, and the
 * way to stop. Only a press here or on the icon lends a tab.
 */
export function WorkBar({
    connection,
    windowId,
}: {
    readonly connection: Connection
    readonly windowId: number
}) {
    const lent = useKept<LentTab>(lentTabKey)
    const key = pressedTabKey(windowId)
    const pressed = useKept<PressedTab>(key)
    const sites = useKept<readonly string[]>(sitesKey, 'local')
    const front = useFrontTab(windowId)
    const [lending, setLending] = useState(false)
    const [problem, setProblem] = useState<LendingProblem | null>(null)

    async function work(tab: PressedTab) {
        setLending(true)
        setProblem(null)
        try {
            await lendTab(tab)
        } catch (error) {
            setProblem(error instanceof LendingError ? error.problem : 'offline')
        } finally {
            setLending(false)
        }
    }

    const handled = useRef<string>(undefined)
    const arrive = useEffectEvent(async (tab: PressedTab) => {
        if (handled.current === tab.id) return
        handled.current = tab.id
        setProblem(null)
        await chrome.storage.session.set({ [key]: { ...tab, fresh: false } })
        const same = lent?.tabId === tab.tabId && hostOf(lent.origin) === hostOf(tab.address)
        // Where the person already said yes, the press on the icon is enough.
        if (!same && !cannotLend(tab.address, connection) && (await isAllowedSite(tab.address)))
            await work(tab)
    })
    const ready = lent !== undefined
    useEffect(() => {
        if (ready && pressed?.fresh) void arrive(pressed)
    }, [pressed, ready])

    if (lent === undefined || pressed === undefined) return null

    const menu = (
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
            <DropdownMenuContent align="end" className="w-max">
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
    const row = (content: ReactNode, below?: ReactNode) => (
        <section role="status" className="shrink-0 bg-surface-inset px-3.5 py-2">
            <div className="flex min-h-7 items-center gap-2 text-sm">
                {content}
                {menu}
            </div>
            {below}
        </section>
    )
    const dot = (color: string) => (
        <span aria-hidden="true" className={`size-2 shrink-0 rounded-full ${color}`} />
    )

    const inFront = front === undefined || front === lent?.tabId
    if (lent !== null)
        return row(
            <>
                {dot('bg-state-published')}
                <span className="grid min-w-0 flex-1">
                    <bdi className="truncate font-medium">{new URL(lent.origin).host}</bdi>
                    {inFront ? (
                        <span className="text-xs text-muted-foreground">{say('lent_frame')}</span>
                    ) : null}
                </span>
                {inFront ? null : (
                    <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => void chrome.tabs.update(lent.tabId, { active: true })}>
                        {say('work_show')}
                    </Button>
                )}
                <Button size="sm" onClick={() => void takeBack(lent.id)}>
                    {say('lent_stop')}
                </Button>
            </>
        )

    const host = pressed === null ? '' : hostOf(pressed.address)
    // Another tab came in front: what is asked must be about the page the person sees.
    if (pressed === null || host === '' || (front !== undefined && front !== pressed.tabId))
        return row(
            <>
                {dot('bg-muted-foreground/50')}
                <span className="min-w-0 flex-1 py-1 text-muted-foreground">
                    {say('work_none')}
                </span>
            </>
        )
    if (cannotLend(pressed.address, connection) || problem === 'work_refused')
        return row(
            <>
                {dot('bg-muted-foreground/50')}
                <span className="min-w-0 flex-1 py-1 text-muted-foreground">
                    {say('work_refused', host)}
                </span>
            </>
        )
    const alert =
        problem === null ? null : (
            <p role="alert" className="py-1 text-sm text-state-failed">
                {say(problem)}
            </p>
        )
    // What it means was said the first time.
    if (sites?.includes(new URL(pressed.address).origin))
        return row(
            <>
                {dot('bg-muted-foreground/50')}
                <bdi className="min-w-0 flex-1 truncate font-medium">{host}</bdi>
                <Button size="sm" disabled={lending} onClick={() => void work(pressed)}>
                    {say('work_button')}
                </Button>
            </>,
            alert
        )
    return row(
        <span className="min-w-0 flex-1 font-medium break-words">{say('work_ask', host)}</span>,
        <div className="mt-1 grid gap-2.5 pb-1.5 text-sm">
            <p>{say('work_can')}</p>
            <p className="text-xs text-muted-foreground">{say('lend_reads')}</p>
            {alert}
            <Button
                disabled={lending}
                onClick={() => void allowSite(pressed.address).then(() => work(pressed))}>
                {say('work_button')}
            </Button>
        </div>
    )
}
