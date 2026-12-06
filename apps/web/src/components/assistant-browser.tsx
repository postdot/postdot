import { Button } from '@postdot/ui/components/button'
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogHeader,
    DialogTitle,
} from '@postdot/ui/components/dialog'
import { Input } from '@postdot/ui/components/input'
import { Label } from '@postdot/ui/components/label'
import { GlobalIcon } from '@solar-icons/react/linear/global'
import { useQuery } from '@tanstack/react-query'
import { useId, useState } from 'react'

import * as m from '@/paraglide/messages.js'

async function command(
    profile: string,
    action: string,
    input: Record<string, unknown> = {},
    signal?: AbortSignal
) {
    const response = await fetch('/api/assistant/browser', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ ...input, profile, action }),
        ...(signal ? { signal } : {}),
    })
    if (!response.ok) throw new Error(m.assistant_browser_error())
    return (await response.json()) as { image?: string; taken?: boolean }
}

export function browserFrameRefetchInterval(status: 'error' | 'pending' | 'success') {
    return status === 'error' ? false : 1000
}

export function AssistantBrowser() {
    const [open, setOpen] = useState(false)
    return (
        <>
            <Button size="sm" variant="ghost" onClick={() => setOpen(true)}>
                <GlobalIcon aria-hidden="true" />
                {m.assistant_browser_title()}
            </Button>
            {open ? <BrowserDialog onClose={() => setOpen(false)} /> : null}
        </>
    )
}

function BrowserDialog({ onClose }: { onClose: () => void }) {
    const [name, setName] = useState('default')
    const [profile, setProfile] = useState<string>()
    const nameId = useId()
    return (
        <Dialog
            open
            onOpenChange={open => {
                if (!open) onClose()
            }}>
            <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-auto sm:max-w-4xl">
                <DialogHeader>
                    <DialogTitle>{m.assistant_browser_title()}</DialogTitle>
                    <DialogDescription>{m.assistant_browser_description()}</DialogDescription>
                </DialogHeader>
                <form
                    className="flex flex-wrap items-end gap-2"
                    onSubmit={event => {
                        event.preventDefault()
                        if (profile !== name) setProfile(name)
                    }}>
                    <div className="grid grow gap-2">
                        <Label htmlFor={nameId}>{m.assistant_browser_session()}</Label>
                        <Input
                            id={nameId}
                            value={name}
                            onChange={event => setName(event.target.value)}
                            pattern="[a-z0-9][a-z0-9\-]{0,39}"
                            required
                        />
                    </div>
                    <Button type="submit" disabled={name === profile}>
                        {m.assistant_browser_watch()}
                    </Button>
                </form>
                {profile ? <BrowserViewport key={profile} profile={profile} /> : null}
            </DialogContent>
        </Dialog>
    )
}

function BrowserViewport({ profile }: { profile: string }) {
    const [url, setUrl] = useState('')
    const [error, setError] = useState<string>()
    const [pending, setPending] = useState(false)
    const addressId = useId()
    const frame = useQuery({
        queryKey: ['assistant-browser-frame', profile],
        queryFn: ({ signal }) => command(profile, 'screenshot', {}, signal),
        refetchInterval: query => browserFrameRefetchInterval(query.state.status),
        gcTime: 0,
        retry: false,
    })
    const taken = frame.data?.taken === true
    async function send(action: string, input?: Record<string, unknown>) {
        setError(undefined)
        try {
            await command(profile, action, input)
        } catch {
            setError(m.assistant_browser_error())
        }
    }
    async function switchControl() {
        setPending(true)
        await send(taken ? 'release' : 'take')
        await frame.refetch()
        setPending(false)
    }
    return (
        <div className="grid min-w-0 gap-3">
            <Button
                className="justify-self-start"
                variant="outline"
                type="button"
                disabled={pending || frame.isPending}
                onClick={() => void switchControl()}>
                {taken ? m.assistant_browser_return() : m.assistant_browser_take()}
            </Button>
            {taken ? (
                <form
                    className="flex flex-wrap items-end gap-2"
                    onSubmit={event => {
                        event.preventDefault()
                        void send('open', { url })
                    }}>
                    <div className="grid grow gap-2">
                        <Label htmlFor={addressId}>{m.assistant_browser_address()}</Label>
                        <Input
                            type="url"
                            required
                            id={addressId}
                            value={url}
                            onChange={event => setUrl(event.target.value)}
                        />
                    </div>
                    <Button type="submit" variant="secondary">
                        {m.assistant_browser_go()}
                    </Button>
                </form>
            ) : null}
            {frame.isPending ? <p role="status">{m.common_loading()}</p> : null}
            {error || frame.isError ? (
                <div className="flex flex-wrap items-center gap-2">
                    <p role="alert">{m.assistant_browser_error()}</p>
                    {frame.isError ? (
                        <Button
                            size="sm"
                            variant="outline"
                            type="button"
                            onClick={() => void frame.refetch()}>
                            {m.common_retry()}
                        </Button>
                    ) : null}
                </div>
            ) : null}
            {frame.data?.image ? (
                <button
                    type="button"
                    className="block min-w-0 overflow-hidden rounded-md text-left"
                    aria-label={m.assistant_browser_page()}
                    disabled={!taken}
                    onKeyDown={event => {
                        if (
                            event.key === 'Tab' ||
                            event.key === 'Escape' ||
                            event.metaKey ||
                            event.ctrlKey ||
                            event.altKey
                        )
                            return
                        event.preventDefault()
                        void send('press', { key: event.key === ' ' ? 'Space' : event.key })
                    }}
                    onPaste={event => {
                        event.preventDefault()
                        void send('type', { text: event.clipboardData.getData('text') })
                    }}
                    onWheel={event => void send('scroll', { delta: event.deltaY })}
                    onClick={event => {
                        if (event.detail === 0) return
                        const image = event.currentTarget.querySelector('img')
                        if (!image) return
                        const bounds = image.getBoundingClientRect()
                        void send('click', {
                            x: ((event.clientX - bounds.left) * image.naturalWidth) / bounds.width,
                            y: ((event.clientY - bounds.top) * image.naturalHeight) / bounds.height,
                        })
                    }}>
                    <img
                        alt=""
                        className="block h-auto w-full"
                        src={`data:image/jpeg;base64,${frame.data.image}`}
                    />
                </button>
            ) : null}
        </div>
    )
}
