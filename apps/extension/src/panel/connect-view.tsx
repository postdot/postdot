import { Button } from '@postdot/ui/components/button'
import { Input } from '@postdot/ui/components/input'
import { Label } from '@postdot/ui/components/label'
import { PostdotLogo } from '@postdot/ui/components/postdot-logo'
import { useEffect, useState } from 'react'

import { addressKey, connect, ConnectionError, permissionFor, serverOrigin } from '../connection'
import { say } from '../words'

export function ConnectView({
    ended,
    onConnected,
}: {
    /** The server ended the connection, rather than the person. */
    readonly ended: boolean
    readonly onConnected: () => void
}) {
    const [address, setAddress] = useState('')
    const [waiting, setWaiting] = useState(false)
    const [problem, setProblem] = useState(ended ? say('session_ended') : '')

    useEffect(() => {
        void chrome.storage.local
            .get<Record<string, string>>(addressKey)
            .then(stored => setAddress(current => current || (stored[addressKey] ?? '')))
    }, [])

    async function submit() {
        setProblem('')
        try {
            const origin = serverOrigin(address)
            // Before anything else is awaited: the browser only asks during the press itself.
            const allowed = await chrome.permissions.request(permissionFor(origin))
            if (!allowed) throw new ConnectionError('pair_permission')
            setWaiting(true)
            await connect(origin)
            onConnected()
        } catch (error) {
            const known = error instanceof ConnectionError ? error : null
            if (known?.address !== undefined) setAddress(known.address)
            setProblem(say(known?.problem ?? 'pair_failed', known?.address))
        } finally {
            setWaiting(false)
        }
    }

    return (
        <form
            className="flex flex-col gap-5 px-5 py-8"
            noValidate
            onSubmit={event => {
                event.preventDefault()
                void submit()
            }}>
            <PostdotLogo className="size-9" />
            <div>
                <h1 className="text-lg font-semibold">{say('pair_title')}</h1>
                <p className="mt-1.5 text-sm text-muted-foreground">{say('pair_help')}</p>
            </div>
            <div className="grid gap-2">
                <Label htmlFor="address">{say('pair_address')}</Label>
                <Input
                    id="address"
                    type="url"
                    dir="ltr"
                    autoComplete="url"
                    spellCheck={false}
                    placeholder="https://postdot.example.com"
                    value={address}
                    disabled={waiting}
                    aria-invalid={problem !== '' && !ended ? true : undefined}
                    aria-describedby="pairing"
                    onChange={event => setAddress(event.target.value)}
                />
                <p
                    id="pairing"
                    role={problem === '' ? 'status' : 'alert'}
                    className={
                        problem === ''
                            ? 'text-sm text-muted-foreground empty:hidden'
                            : 'text-sm text-state-failed'
                    }>
                    {problem || (waiting ? say('pair_waiting') : '')}
                </p>
            </div>
            <Button type="submit" size="lg" disabled={waiting || address.trim() === ''}>
                {say('pair_button')}
            </Button>
        </form>
    )
}
