import { Button } from '@postdot/ui/components/button'
import { IconButton } from '@postdot/ui/components/icon-button'
import { Input } from '@postdot/ui/components/input'
import { Skeleton } from '@postdot/ui/components/skeleton'
import { cn } from '@postdot/ui/lib/utils'
import { CopyIcon } from '@solar-icons/react/linear/copy'
import { useEffect, useState } from 'react'

import { readDueContent, readMedia, recordPublished, ServerRefusal, type DuePost } from '../api'
import { webAddress } from '../capture'
import { copyPicture, copyText, isCopyable } from '../clipboard'
import type { Handoff } from '../handoff'
import { networks, type HandoffContent } from '../networks'
import { say, type Word } from '../words'
import { HandoffMediaRow, type LoadedMedia } from './handoff-media'

interface Loaded {
    readonly content: HandoffContent
    /** The files of each message, in its order. */
    readonly media: readonly (readonly LoadedMedia[])[]
}

function CopyableText({
    text,
    className,
    onCopy,
}: {
    readonly text: string
    readonly className: string
    readonly onCopy: () => void
}) {
    return (
        <div className="flex items-start gap-1">
            <p
                dir="auto"
                className={cn('min-w-0 flex-1 pt-1.5 break-words whitespace-pre-wrap', className)}>
                {text}
            </p>
            <IconButton
                type="button"
                variant="ghost"
                label={`${say('handoff_copy_text')}: ${text.slice(0, 40)}`}
                onClick={onCopy}>
                <CopyIcon />
            </IconButton>
        </div>
    )
}

/**
 * One post to publish by hand: what to publish, the way into the network's composer, then the
 * address of the result. The person publishes; this only prepares and records.
 */
export function HandoffView({
    due,
    handoff,
    onChange,
    onFail,
    onRecorded,
}: {
    readonly due: DuePost
    readonly handoff: Handoff
    readonly onChange: (handoff: Handoff) => void
    /** A failure this view has no words for. */
    readonly onFail: (error: unknown) => void
    readonly onRecorded: () => void
}) {
    const { projectId } = handoff
    const [loaded, setLoaded] = useState<Loaded>()
    const [notes, setNotes] = useState<readonly Word[]>([])
    const [refusal, setRefusal] = useState<Word | null>(null)
    const [recording, setRecording] = useState(false)

    useEffect(() => {
        let current = true
        async function load() {
            const content = await readDueContent(projectId, due)
            const media = await Promise.all(
                content.messages.map(message =>
                    Promise.all(
                        message.media.map(async item => ({
                            ...item,
                            ...(await readMedia(projectId, item.assetId, 'pictures')),
                        }))
                    )
                )
            )
            if (current) setLoaded({ content, media })
        }
        load().catch(error => current && onFail(error))
        return () => {
            current = false
        }
    }, [projectId, due, onFail])

    const network = handoff.network === null ? null : networks[handoff.network]

    // The name of a post in Postdot is shown only where the network will ask for a title.
    const title =
        loaded !== undefined && (loaded.content.titled || handoff.network === 'daily')
            ? loaded.content.title
            : ''

    const copy = (work: Promise<void>, done: readonly Word[] = ['copied']) =>
        work.then(
            () => setNotes(done),
            () => setNotes(['copy_failed'])
        )

    async function start() {
        if (loaded === undefined) return
        const { content, media } = loaded
        const text = content.messages[0]?.text ?? ''
        const composer = network?.composer(content)
        // The clipboard holds one thing: the text when the address could not take it, else the
        // first picture. It is written first, while this panel still has the focus.
        const picture = media[0]?.find(({ bytes }) => bytes !== null && isCopyable(bytes))?.bytes
        if (composer?.filled !== true) await copy(copyText(text), ['handoff_text_paste'])
        else if (picture)
            await copy(copyPicture(picture), ['handoff_text_ready', 'handoff_picture_paste'])
        else setNotes(['handoff_text_ready'])
        onChange({ ...handoff, started: true })
        if (composer !== undefined) await chrome.tabs.create({ url: composer.address })
    }

    async function record() {
        const typed = handoff.address.trim()
        const address = webAddress(typed)
        if (typed !== '' && address === '') {
            setRefusal('handoff_address_invalid')
            return
        }
        setRefusal(null)
        setRecording(true)
        try {
            await recordPublished(projectId, due.id, address)
            onRecorded()
        } catch (error) {
            const status = error instanceof ServerRefusal ? error.status : 0
            if (status === 403) setRefusal('handoff_right')
            else if (status === 404) setRefusal('handoff_gone')
            else onFail(error)
            setRecording(false)
        }
    }

    const problem = refusal ?? (handoff.elsewhere ? 'handoff_elsewhere' : null)

    return (
        <div className="flex flex-1 flex-col">
            <div className="flex flex-1 flex-col gap-4 px-4 pt-1 pb-4">
                {loaded === undefined ? (
                    <Skeleton className="h-40 w-full" />
                ) : (
                    <>
                        {title === '' ? null : (
                            <CopyableText
                                className="text-base font-semibold"
                                text={title}
                                onCopy={() => void copy(copyText(title))}
                            />
                        )}
                        {loaded.content.messages.map((message, index) => (
                            <section key={index} className="grid gap-2">
                                {message.text === '' ? null : (
                                    <CopyableText
                                        className="text-sm"
                                        text={message.text}
                                        onCopy={() => void copy(copyText(message.text))}
                                    />
                                )}
                                {loaded.media[index]!.length === 0 ? null : (
                                    <ul className="grid gap-2">
                                        {loaded.media[index]!.map((media, position) => (
                                            <HandoffMediaRow
                                                key={`${media.assetId}-${position}`}
                                                projectId={projectId}
                                                media={media}
                                                position={position + 1}
                                                onCopy={work => void copy(work)}
                                                onFail={onFail}
                                            />
                                        ))}
                                    </ul>
                                )}
                            </section>
                        ))}
                    </>
                )}
            </div>
            <footer className="sticky bottom-0 grid gap-3 bg-background px-4 pt-2 pb-4">
                <div role="status" className="grid gap-1 text-sm empty:hidden">
                    {notes.map(note => (
                        <p key={note}>{say(note)}</p>
                    ))}
                </div>
                {handoff.started ? (
                    <form
                        className="grid gap-3"
                        noValidate
                        onSubmit={event => {
                            event.preventDefault()
                            void record()
                        }}>
                        <div className="grid gap-1.5">
                            <label htmlFor="published-address" className="text-sm font-medium">
                                {say('handoff_address')}
                            </label>
                            <Input
                                id="published-address"
                                type="url"
                                dir="ltr"
                                autoComplete="off"
                                placeholder="https://"
                                aria-describedby="published-address-help"
                                aria-invalid={problem === 'handoff_address_invalid'}
                                value={handoff.address}
                                disabled={recording}
                                onChange={event => {
                                    setRefusal(null)
                                    onChange({
                                        ...handoff,
                                        address: event.target.value,
                                        elsewhere: false,
                                    })
                                }}
                            />
                            {problem === null ? (
                                <p
                                    id="published-address-help"
                                    className="text-xs text-muted-foreground">
                                    {say('handoff_address_help')}
                                </p>
                            ) : (
                                <p
                                    id="published-address-help"
                                    role="alert"
                                    className="text-sm text-state-failed">
                                    {say(problem)}
                                </p>
                            )}
                        </div>
                        <Button size="lg" type="submit" disabled={recording}>
                            {say('handoff_done')}
                        </Button>
                    </form>
                ) : null}
                <Button
                    size="lg"
                    type="button"
                    variant={handoff.started ? 'ghost' : 'default'}
                    disabled={loaded === undefined || recording}
                    onClick={() => void start()}>
                    {network === null
                        ? say('handoff_copy_text')
                        : say('handoff_open', network.name)}
                </Button>
            </footer>
        </div>
    )
}
