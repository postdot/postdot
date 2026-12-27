import { TooltipProvider } from '@postdot/ui/components/tooltip'
import { useState } from 'react'

import { connectionKey, type Connection } from '../connection'
import { ConnectView } from './connect-view'
import { useKept } from './kept'
import { usePanelLine } from './panel-line'
import { StudioFrame } from './studio-frame'
import { WorkBar } from './work-bar'

export function App({ windowId }: { readonly windowId: number }) {
    // As it is now: another window, or the server, may end it.
    const connection = useKept<Connection>(connectionKey, 'local')
    const [ended, setEnded] = useState(false)
    const workHere = usePanelLine(windowId)
    if (connection === undefined) return null
    return (
        <TooltipProvider>
            <div className="flex h-svh flex-col bg-background text-foreground">
                {connection === null ? (
                    <main>
                        <ConnectView ended={ended} onConnected={() => setEnded(false)} />
                    </main>
                ) : (
                    <>
                        <WorkBar
                            connection={connection}
                            windowId={windowId}
                            onWorkHere={workHere}
                        />
                        <StudioFrame
                            key={connection.clientId}
                            connection={connection}
                            windowId={windowId}
                            onEnded={() => setEnded(true)}
                        />
                    </>
                )}
            </div>
        </TooltipProvider>
    )
}
