import { useCallback, useEffect, useRef, useState } from 'react'

import { captureKey, type Capture, type PictureCapture } from '../capture'
import { emptyDraft, withCapture, type Draft } from '../draft'
import { dropPicture, keepPicture, takePicture } from '../pictures'

const draftKey = (windowId: number) => `draft:${windowId}`

/**
 * The post being written in this window. It lives in the memory of the browser, so closing the
 * panel loses nothing and closing the browser leaves nothing behind.
 */
export function useDraft(windowId: number) {
    const [draft, setDraft] = useState<Draft | null>(null)
    /** Why the last page or picture could not be brought in. */
    const [refusal, setRefusal] = useState<'page_closed' | 'picture_failed' | null>(null)
    const latest = useRef<Draft | null>(null)

    const change = useCallback(
        (update: (draft: Draft) => Draft) => {
            if (latest.current === null) return
            latest.current = update(latest.current)
            setDraft(latest.current)
            void chrome.storage.session.set({ [draftKey(windowId)]: latest.current })
        },
        [windowId]
    )

    /** A change by the person: the next save is another creation. */
    const edit = useCallback(
        (update: Partial<Draft>) =>
            change(current => ({ ...current, ...update, submissionId: crypto.randomUUID() })),
        [change]
    )

    const addPicture = useCallback(
        async (picture: Blob | { readonly remote: string }) => {
            const id = crypto.randomUUID()
            if (picture instanceof Blob) await keepPicture(id, picture)
            change(current => ({
                ...current,
                submissionId: crypto.randomUUID(),
                pictures: [
                    ...current.pictures,
                    {
                        id,
                        description: '',
                        ...(picture instanceof Blob ? {} : { remote: picture.remote }),
                    },
                ],
            }))
        },
        [change]
    )

    const bringPicture = useCallback(
        async (from: Pick<PictureCapture, 'tabId' | 'frameId' | 'source'>) => {
            setRefusal(null)
            const taken = await takePicture(from)
            if (taken === null) setRefusal('picture_failed')
            else await addPicture('bytes' in taken ? taken.bytes : taken)
        },
        [addPicture]
    )

    const receive = useCallback(
        (capture: Capture | undefined) => {
            const current = latest.current
            if (capture === undefined || current === null || current.lastCaptureId === capture.id)
                return
            setRefusal(capture.kind === 'closed' ? 'page_closed' : null)
            change(before => {
                const after = withCapture(before, capture)
                return after.text === before.text
                    ? after
                    : { ...after, submissionId: crypto.randomUUID() }
            })
            if (capture.kind === 'picture') void bringPicture(capture)
        },
        [bringPicture, change]
    )

    useEffect(() => {
        const key = captureKey(windowId)
        void chrome.storage.session
            .get<Record<string, unknown>>([draftKey(windowId), key])
            .then(stored => {
                latest.current =
                    (stored[draftKey(windowId)] as Draft | undefined) ??
                    emptyDraft(crypto.randomUUID())
                setDraft(latest.current)
                receive(stored[key] as Capture | undefined)
            })
        const follow = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
            if (area === 'session') receive(changes[key]?.newValue as Capture | undefined)
        }
        chrome.storage.onChanged.addListener(follow)
        return () => chrome.storage.onChanged.removeListener(follow)
    }, [receive, windowId])

    const removePicture = useCallback(
        (id: string) => {
            void dropPicture(id)
            edit({ pictures: latest.current?.pictures.filter(picture => picture.id !== id) ?? [] })
        },
        [edit]
    )

    const clear = useCallback(() => {
        for (const { id } of latest.current?.pictures ?? []) void dropPicture(id)
        setRefusal(null)
        change(current => emptyDraft(crypto.randomUUID(), current.lastCaptureId))
    }, [change])

    return { draft, refusal, change, edit, addPicture, bringPicture, removePicture, clear }
}
