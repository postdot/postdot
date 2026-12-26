import { Button } from '@postdot/ui/components/button'
import { IconButton } from '@postdot/ui/components/icon-button'
import { AltArrowLeftIcon } from '@solar-icons/react/linear/alt-arrow-left'
import { useEffect, useState } from 'react'

import type { Connection } from '../connection'
import {
    canLend,
    cannotLend,
    LendingError,
    lendTab,
    lentTabKey,
    pressedTabKey,
    takeBack,
    type LendingProblem,
    type LentTab,
    type PressedTab,
} from '../lent-tab'
import { say } from '../words'

/** What the worker keeps under a name, as it changes. */
function useKept<Value>(key: string): Value | null {
    const [value, setValue] = useState<Value | null>(null)
    useEffect(() => {
        void chrome.storage.session
            .get<Record<string, Value>>(key)
            .then(stored => setValue(stored[key] ?? null))
        const follow = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
            const change = changes[key]
            if (area === 'session' && change !== undefined)
                setValue((change.newValue as Value | undefined) ?? null)
        }
        chrome.storage.onChanged.addListener(follow)
        return () => chrome.storage.onChanged.removeListener(follow)
    }, [key])
    return value
}

/** The tab on which the icon was pressed, when it can be lent and is not yet. */
export function useOfferedTab(windowId: number, connection: Connection): PressedTab | null {
    const pressed = useKept<PressedTab>(pressedTabKey(windowId))
    const lent = useKept<LentTab>(lentTabKey)
    const [allowed, setAllowed] = useState(false)
    const possible =
        pressed !== null &&
        lent?.tabId !== pressed.tabId &&
        !cannotLend(pressed.address, connection)
    useEffect(() => {
        if (!possible) return
        let current = true
        canLend().then(
            answer => current && setAllowed(answer),
            () => current && setAllowed(false)
        )
        return () => {
            current = false
        }
    }, [possible, pressed])
    return possible && allowed ? pressed : null
}

/** What lending means, then the press that does it. */
export function LendView({
    tab,
    onLeave,
}: {
    readonly tab: PressedTab
    readonly onLeave: () => void
}) {
    const [lending, setLending] = useState(false)
    const [problem, setProblem] = useState<LendingProblem | null>(null)
    const { host } = new URL(tab.address)

    async function lend() {
        setLending(true)
        setProblem(null)
        try {
            await lendTab(tab)
            onLeave()
        } catch (error) {
            setProblem(error instanceof LendingError ? error.problem : 'offline')
        } finally {
            setLending(false)
        }
    }

    return (
        <>
            <div className="flex items-center gap-1 px-2.5 pb-1">
                <IconButton type="button" variant="ghost" label={say('back')} onClick={onLeave}>
                    <AltArrowLeftIcon className="rtl:-scale-x-100" />
                </IconButton>
                <h2 className="min-w-0 truncate text-sm font-medium">{say('lend_tab')}</h2>
            </div>
            <div className="flex flex-1 flex-col gap-4 px-4 pt-1 pb-4 text-sm">
                <div className="grid rounded-md bg-surface-inset px-3 py-2.5">
                    <bdi className="truncate font-medium">{tab.title || host}</bdi>
                    <bdi className="truncate text-xs text-muted-foreground">{host}</bdi>
                </div>
                <p>{say('lend_can', host)}</p>
                <p>{say('lend_asks')}</p>
                <p className="text-muted-foreground">{say('lend_reads')}</p>
                {problem === null ? null : (
                    <p role="alert" className="text-state-failed">
                        {say(problem)}
                    </p>
                )}
                <Button size="lg" disabled={lending} onClick={() => void lend()}>
                    {say('lend_confirm')}
                </Button>
            </div>
        </>
    )
}

/** Says that a tab is lent, whatever else the panel shows, with the way to stop. */
export function LentBar({ connection }: { readonly connection: Connection }) {
    const lent = useKept<LentTab>(lentTabKey)
    if (lent === null) return null
    return (
        <section role="status" className="grid gap-2 bg-surface-inset px-4 py-3">
            <p className="flex items-center gap-2 text-sm font-medium">
                <span
                    aria-hidden="true"
                    className="size-2 shrink-0 rounded-full bg-state-published"
                />
                <span className="min-w-0 break-words">
                    {say('lent_title', new URL(lent.origin).host)}
                </span>
            </p>
            <div className="flex gap-2">
                <Button size="sm" onClick={() => void takeBack(lent.id)}>
                    {say('lent_stop')}
                </Button>
                <Button
                    size="sm"
                    variant="ghost"
                    onClick={() =>
                        void chrome.tabs.create({ url: `${connection.studio}/dashboard` })
                    }>
                    {say('open_in_postdot')}
                </Button>
            </div>
        </section>
    )
}
