import { Button } from '@postdot/ui/components/button'
import { Input } from '@postdot/ui/components/input'
import { Label } from '@postdot/ui/components/label'
import { PostdotLogo } from '@postdot/ui/components/postdot-logo'
import { useEffect, useState } from 'react'

import { addressKey, connect, ConnectionError, permissionFor, serverOrigin } from '../connection'
import { changeSettings, everySite } from '../settings'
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
    const [sites, setSites] = useState<'all' | 'chosen'>('all')
    const [waiting, setWaiting] = useState(false)
    const [sessionEnded, setSessionEnded] = useState(ended)
    const [problem, setProblem] = useState('')

    useEffect(() => {
        void chrome.storage.local
            .get<Record<string, string>>(addressKey)
            .then(stored => setAddress(current => current || (stored[addressKey] ?? '')))
    }, [])

    async function submit() {
        setSessionEnded(false)
        setProblem('')
        try {
            const origin = serverOrigin(address)
            // Before anything else is awaited: the browser only asks during the press itself.
            // One question for everything, their own server included.
            const allowed = await chrome.permissions.request({
                ...(sites === 'all' ? everySite : permissionFor(origin)),
                permissions: ['tabs'],
            })
            if (!allowed) throw new ConnectionError('pair_permission')
            setWaiting(true)
            await connect(origin).catch(async (error: unknown) => {
                // The browser keeps no access to a site that turned out not to be their Postdot.
                const { origins = [] } = await chrome.permissions.getAll()
                if (origins.length > 0)
                    await chrome.permissions.remove({ origins }).catch(() => undefined)
                throw error
            })
            await changeSettings({ sites: sites === 'all' ? 'all' : [] })
            onConnected()
        } catch (error) {
            const known = error instanceof ConnectionError ? error : null
            if (known?.address !== undefined) setAddress(known.address)
            // Both sentences that name an address: the one the server gives, or the one typed.
            setProblem(say(known?.problem ?? 'pair_failed', known?.address ?? address.trim()))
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
                    aria-invalid={problem !== '' ? true : undefined}
                    aria-describedby="address-help pairing-status pairing-error"
                    onChange={event => setAddress(event.target.value)}
                />
                <p id="address-help" className="text-sm text-muted-foreground">
                    {say('pair_address_help')}
                </p>
                <p
                    id="pairing-status"
                    role="status"
                    className="text-sm text-muted-foreground empty:hidden">
                    {waiting ? say('pair_waiting') : sessionEnded ? say('session_ended') : ''}
                </p>
                <p
                    id="pairing-error"
                    role="alert"
                    className="text-sm text-state-failed empty:hidden">
                    {problem}
                </p>
            </div>
            <fieldset className="grid gap-2" disabled={waiting}>
                <legend className="mb-2 text-sm font-medium">{say('pair_sites')}</legend>
                {(['all', 'chosen'] as const).map(choice => (
                    <label key={choice} className="flex items-center gap-2.5 text-sm">
                        <input
                            type="radio"
                            name="sites"
                            className="size-4 accent-primary"
                            checked={sites === choice}
                            onChange={() => setSites(choice)}
                        />
                        {say(choice === 'all' ? 'sites_all' : 'sites_chosen')}
                    </label>
                ))}
                <p className="text-sm text-muted-foreground">{say('pair_does')}</p>
            </fieldset>
            <Button type="submit" size="lg" disabled={waiting || address.trim() === ''}>
                {say('pair_button')}
            </Button>
        </form>
    )
}
