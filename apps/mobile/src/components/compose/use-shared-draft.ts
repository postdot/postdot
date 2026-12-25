import { useCallback, useEffect, useRef, useState } from 'react'
import { AppState } from 'react-native'

import {
    composeDraftKey,
    isEmptyComposeDraft,
    type ComposeDraft,
    type ComposeDraftScope,
} from '../../lib/compose-draft'
import type { CivilDateTime } from '../../lib/dates'
import {
    contentFromDraft,
    draftFromContent,
    EMPTY_BASE,
    isDraftConflict,
    parseBase,
    readSharedDraft,
    removeSharedDraft,
    resolveDrafts,
    sameContent,
    writeSharedDraft,
    type SharedDraft,
    type SharedDraftBase,
    type SharedDraftContent,
} from '../../lib/shared-draft'
import { useApp } from '../../lib/state'
import { draftStorage } from '../../lib/storage'

const WRITE_AFTER_MS = 1200

interface SharedDraftInput {
    /** False while editing an existing post, or before the phone's own copy and channels are read. */
    readonly ready: boolean
    readonly scope: ComposeDraftScope | null
    readonly draft: ComposeDraft
    /** Nothing was written by the person yet, whatever the composer put there itself. */
    readonly pristine: boolean
    readonly civil: CivilDateTime
    readonly automatic: ReadonlySet<string>
    /** Pictures on the server, by the file they came from. */
    readonly uploads: { readonly current: Map<string, string> }
    /** Sends the pictures picked on this phone that can go ahead of the post. */
    readonly sendPictures: () => Promise<void>
    readonly apply: (draft: ComposeDraft) => void
    readonly clear: () => void
}

export interface SharedDraftHandle {
    /** Both sides changed the post: the other one, until the person says which stays. */
    readonly choice: SharedDraftContent | null
    readonly keepMine: () => void
    readonly takeOther: () => void
    /** Throws the post away on both sides. */
    readonly discard: () => void
    /** Waits for what is being saved, and names the draft a new post replaces. */
    readonly settle: () => Promise<
        { readonly expectedRevision: number; readonly expectedDraftId: string } | undefined
    >
    /** The post exists: nothing is left to share. */
    readonly finish: () => void
}

const targetIdsOf = (content: SharedDraftContent | undefined) =>
    new Map((content?.publicationTargets ?? []).map(({ channelId, id }) => [channelId, id]))

/**
 * Keeps the new post of the phone and the one of Studio the same. Every failure is quiet: the
 * phone's own copy is already written, and the next change tries again.
 */
export function useSharedDraft(input: SharedDraftInput): SharedDraftHandle {
    const { client, projectId, projectTimeZone } = useApp()
    const [choice, setChoice] = useState<SharedDraftContent | null>(null)
    const latest = useRef<SharedDraftInput>(input)
    latest.current = input
    const base = useRef<SharedDraftBase>(EMPTY_BASE)
    const other = useRef<SharedDraft | null>(null)
    // Closed until both sides were compared once, while a choice waits, and once the post exists.
    const open = useRef(false)
    const finished = useRef(false)
    const queue = useRef<Promise<void>>(Promise.resolve())
    const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
    const key = input.scope === null ? null : `${composeDraftKey(input.scope)}:shared`

    /** The post as this phone would write it to the server, or null when there is none. */
    const local = useCallback(() => {
        const { automatic, civil, draft, pristine, uploads } = latest.current
        if (pristine || isEmptyComposeDraft(draft)) return null
        return contentFromDraft(draft, {
            civil,
            automatic,
            assetOf: uri => uploads.current.get(uri),
            targetIds: targetIdsOf(base.current.draft?.content),
        })
    }, [])

    const remember = useCallback(
        async (next: Omit<SharedDraftBase, 'uploads'>) => {
            const used = new Set(latest.current.draft.media.map(({ uri }) => uri))
            base.current = {
                ...next,
                uploads: Object.fromEntries(
                    [...latest.current.uploads.current].filter(([uri]) => used.has(uri))
                ),
            }
            if (key === null) return
            await draftStorage.setItem(key, JSON.stringify(base.current)).catch(() => undefined)
        },
        [key]
    )

    /** What the composer shows from now on, known at once and not only after it rendered. */
    const show = useCallback((draft: ComposeDraft | null) => {
        const now = latest.current
        if (draft === null) now.clear()
        else now.apply(draft)
        latest.current = {
            ...now,
            pristine: draft === null,
            draft: draft ?? {
                ...now.draft,
                title: '',
                text: '',
                versions: {},
                media: [],
                libraryMedia: [],
                gif: null,
            },
        }
    }, [])

    const take = useCallback(
        async (remote: SharedDraft) => {
            const { automatic, civil } = latest.current
            const draft = draftFromContent(remote.content, {
                timeZone: projectTimeZone,
                now: Date.now(),
                automatic,
            })
            // Said as this phone says it, so showing it is not mistaken for changing it.
            const content = contentFromDraft(draft, {
                civil,
                automatic,
                assetOf: () => undefined,
                targetIds: targetIdsOf(remote.content),
            })
            show(draft)
            await remember({ draft: { ...remote, content } })
        },
        [projectTimeZone, remember, show]
    )

    /** Compares both sides, and goes on with the one that moved. */
    const compare = useCallback(async () => {
        if (client === null || projectId === null) return
        open.current = false
        const remote = await readSharedDraft(client, projectId)
        if (finished.current) return
        const mine = local()
        const { draft, uploads } = latest.current
        const resolution = resolveDrafts({
            local: mine,
            localOnly: draft.media.some(({ uri }) => !uploads.current.has(uri)),
            base: base.current,
            remote,
        })
        if (resolution === 'ask') {
            other.current = remote
            setChoice(remote?.content ?? null)
            return
        }
        if (resolution === 'remote' && remote !== null) await take(remote)
        else if (resolution === 'gone') {
            show(null)
            await remember({ draft: null })
        } else if (resolution === 'discard' && remote !== null) {
            await removeSharedDraft(client, projectId, remote)
            await remember({ draft: null })
        } else if (remote === null || (mine !== null && sameContent(mine, remote.content))) {
            await remember({ draft: remote })
        }
        open.current = true
    }, [client, projectId, local, remember, show, take])

    /** Writes what changed since both sides last agreed. */
    const push = useCallback(async () => {
        if (client === null || projectId === null || finished.current) return
        if (!open.current) {
            // Not compared yet: the network was away when the composer opened.
            if (other.current === null) await compare()
            if (!open.current) return
        }
        await latest.current.sendPictures()
        const mine = local()
        const known = base.current.draft
        if (mine === null) {
            if (known === null) return
            await removeSharedDraft(client, projectId, known)
            await remember({ draft: null })
            return
        }
        if (known !== null && sameContent(mine, known.content)) return
        try {
            const saved = await writeSharedDraft(client, projectId, mine, known)
            await remember({ draft: { ...saved, content: mine } })
        } catch (caught) {
            if (!isDraftConflict(caught)) throw caught
            await compare()
        }
    }, [client, projectId, compare, local, remember])

    const enqueue = useCallback((work: () => Promise<void>) => {
        queue.current = queue.current.then(work).catch(() => undefined)
        return queue.current
    }, [])

    const forgetTimer = useCallback(() => {
        if (timer.current === null) return false
        clearTimeout(timer.current)
        timer.current = null
        return true
    }, [])

    // The first comparison, once the phone knows its own side.
    useEffect(() => {
        if (!input.ready || key === null) return
        let live = true
        void enqueue(async () => {
            if (!live) return
            base.current = parseBase(await draftStorage.getItem(key).catch(() => null))
            for (const [uri, assetId] of Object.entries(base.current.uploads))
                latest.current.uploads.current.set(uri, assetId)
            await push()
        })
        return () => {
            live = false
        }
    }, [input.ready, key, enqueue, push])

    // Every change, a moment after the last one.
    const written = JSON.stringify(input.draft)
    useEffect(() => {
        if (!input.ready || finished.current) return
        forgetTimer()
        timer.current = setTimeout(() => {
            timer.current = null
            void enqueue(push)
        }, WRITE_AFTER_MS)
    }, [input.ready, written, enqueue, forgetTimer, push])

    // Leaving the app or the composer does not wait for that moment.
    useEffect(() => {
        const now = () => {
            if (forgetTimer()) void enqueue(push)
        }
        const subscription = AppState.addEventListener('change', state => {
            if (state !== 'active') now()
        })
        return () => {
            subscription.remove()
            now()
        }
    }, [enqueue, forgetTimer, push])

    return {
        choice,
        keepMine() {
            const theirs = other.current
            setChoice(null)
            void enqueue(async () => {
                other.current = null
                await remember({ draft: theirs })
                open.current = true
                await push()
            })
        },
        takeOther() {
            const theirs = other.current
            setChoice(null)
            void enqueue(async () => {
                other.current = null
                if (theirs !== null) await take(theirs)
                open.current = true
            })
        },
        discard() {
            forgetTimer()
            setChoice(null)
            void enqueue(async () => {
                const known = base.current.draft
                // The other version was never shown: throwing this one away leaves it there.
                const unseen = other.current !== null
                other.current = null
                if (unseen || known === null || client === null || projectId === null) {
                    await remember({ draft: null })
                    return
                }
                await remember({ draft: known, discarded: true })
                await removeSharedDraft(client, projectId, known)
                await remember({ draft: null })
            })
        },
        async settle() {
            forgetTimer()
            await queue.current
            const known = base.current.draft
            return known === null || other.current !== null
                ? undefined
                : { expectedRevision: known.revision, expectedDraftId: known.id }
        },
        finish() {
            finished.current = true
            forgetTimer()
            void remember({ draft: null })
        },
    }
}
