import { TooltipProvider } from '@postdot/ui/components/tooltip'
import { useEffect, useState } from 'react'

import { connectionKey, savedConnection, type Connection } from '../connection'
import { ComposeView } from './compose-view'
import { ConnectView } from './connect-view'
import { LentBar } from './lend-view'

/** The connection as it is now: another window, or the server, may end it. */
function useConnection(): Connection | null | undefined {
    const [connection, setConnection] = useState<Connection | null>()
    useEffect(() => {
        void savedConnection().then(setConnection)
        const follow = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
            const change = changes[connectionKey]
            if (area === 'local' && change !== undefined)
                setConnection((change.newValue as Connection | undefined) ?? null)
        }
        chrome.storage.onChanged.addListener(follow)
        return () => chrome.storage.onChanged.removeListener(follow)
    }, [])
    return connection
}

export function App({ windowId }: { readonly windowId: number }) {
    const connection = useConnection()
    const [ended, setEnded] = useState(false)
    if (connection === undefined) return null
    return (
        <TooltipProvider>
            <main className="flex min-h-svh flex-col bg-background text-foreground">
                {connection === null ? (
                    <ConnectView ended={ended} onConnected={() => setEnded(false)} />
                ) : (
                    <>
                        <LentBar connection={connection} />
                        <ComposeView
                            key={connection.origin}
                            connection={connection}
                            windowId={windowId}
                            onEnded={() => setEnded(true)}
                        />
                    </>
                )}
            </main>
        </TooltipProvider>
    )
}
