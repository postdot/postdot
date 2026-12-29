import { RichText } from '@atproto/api'
import {
    readRemoteEditResponse,
    type RemoteEditOutcome,
    type RemoteEditRequest,
} from '@postdot/core'

import { BLUESKY_MAX_GRAPHEMES, BLUESKY_MAX_TEXT_LENGTH } from './contract'
import { BLUESKY_EDIT_WINDOW_MS } from './edit-rules'
import { BLUESKY_PUBLIC_APPVIEW_URL } from './quote'
import { parseBlueskyPostUri } from './removal'

type EditFetcher = (input: string, init?: RequestInit) => Promise<Response>
type EditFailure = Extract<RemoteEditOutcome, { code: string }>
type Json = Record<string, unknown>

export interface BlueskyEditablePost {
    readonly did: string
    readonly rkey: string
    readonly cid: string
    readonly record: Json
    /** Asks Bluesky, for a few seconds, whether readers see the edit. */
    readonly shown: (cid: string) => Promise<boolean>
}

/** How often, and how many times, the edited post is looked for. */
const LOOK_INTERVAL_MS = 1_000
const LOOKS = 8

function failure(code: string, message: string): EditFailure {
    return { state: 'failed', code, message }
}

const closed = () =>
    failure(
        'edit_window_closed',
        'Bluesky accepts one edit, within five minutes of publishing. This post can no longer be edited'
    )

/**
 * Reads the post on both sides of Bluesky. The account's own server saves any change to a
 * record, but readers get theirs from the network, which silently ignores an edit that is late,
 * second or too large. So what the network would refuse is refused here, before anything is
 * written (atproto `post-edit.ts`, bluesky-social/atproto#6012).
 */
export async function readBlueskyEditablePost(input: {
    readonly did: string
    readonly uri: string
    /** Speaks to the account's own server, by path. */
    readonly account: EditFetcher
    /** Speaks to the public network, without the account's credential. */
    readonly network: EditFetcher
    readonly now: () => number
    readonly wait?: (milliseconds: number) => Promise<void>
}): Promise<BlueskyEditablePost | EditFailure> {
    const post = parseBlueskyPostUri(input.uri)
    if (!post || post.did !== input.did)
        return failure('invalid_request', 'The recorded Bluesky post address is invalid')

    async function readPublic(): Promise<Json | null | undefined> {
        const url = new URL('/xrpc/app.bsky.feed.getPosts', BLUESKY_PUBLIC_APPVIEW_URL)
        url.searchParams.set('uris', input.uri)
        const response = await input.network(url.href, { redirect: 'manual' })
        if (!response.ok) return undefined
        const { posts } = await readRemoteEditResponse(response)
        if (!Array.isArray(posts)) return undefined
        return (posts as Json[]).find(item => item?.uri === input.uri) ?? null
    }

    const seen = await readPublic()
    if (seen === undefined)
        return failure(
            'provider_unavailable',
            'Bluesky could not say whether this post can still be edited. Try again'
        )
    if (seen === null)
        return failure(
            'remote_post_not_found',
            'Bluesky does not show this post yet. Try again in a few seconds'
        )
    const indexedAt = Date.parse(String(seen.indexedAt))
    if (
        seen.editedAt !== undefined ||
        !Number.isFinite(indexedAt) ||
        input.now() >= indexedAt + BLUESKY_EDIT_WINDOW_MS
    )
        return closed()

    const query = new URLSearchParams({
        repo: input.did,
        collection: 'app.bsky.feed.post',
        rkey: post.rkey,
    })
    const response = await input.account(`/xrpc/com.atproto.repo.getRecord?${query}`, {
        redirect: 'manual',
    })
    const { uri, cid, value } = await readRemoteEditResponse(response)
    if (
        !response.ok ||
        uri !== input.uri ||
        typeof cid !== 'string' ||
        !cid ||
        !value ||
        typeof value !== 'object' ||
        Array.isArray(value) ||
        typeof (value as Json).text !== 'string'
    )
        return failure('remote_post_not_found', 'The Bluesky post could not be read')
    if (cid !== seen.cid)
        return failure('post_changed', 'The Bluesky post changed. Look at it there before editing')

    if (input.now() >= indexedAt + BLUESKY_EDIT_WINDOW_MS) return closed()

    const wait = input.wait ?? (ms => new Promise(resolve => setTimeout(resolve, ms)))
    return {
        did: input.did,
        rkey: post.rkey,
        cid,
        record: value as Json,
        async shown(expectedCid) {
            for (let look = 0; look < LOOKS; look++) {
                await wait(LOOK_INTERVAL_MS)
                const view = await readPublic()
                if (
                    view?.cid === expectedCid &&
                    typeof view.editedAt === 'string' &&
                    Number.isFinite(Date.parse(view.editedAt))
                )
                    return true
            }
            return false
        },
    }
}

/** Links and hashtags of a text, as publishing finds them. Mentions are never sent. */
function linksOf(text: string) {
    const rich = new RichText({ text })
    rich.detectFacetsWithoutResolution()
    return (rich.facets ?? []).filter(facet =>
        facet.features.every(feature => feature.$type !== 'app.bsky.richtext.facet#mention')
    )
}

/** What a list of links points to, without where each one sits in the text. */
function targetsOf(facets: unknown): string {
    return JSON.stringify(
        (Array.isArray(facets) ? facets : []).map(facet =>
            ((facet as { features?: Json[] }).features ?? []).map(feature => [
                feature.$type,
                feature.uri ?? feature.tag ?? feature.did,
            ])
        )
    )
}

/** Only the text changes, and the place of its links: Bluesky refuses any other difference. */
export function blueskyEditRequest(
    post: BlueskyEditablePost,
    text: string
): RemoteEditRequest | EditFailure {
    if (!text.trim()) return failure('invalid_content', 'Bluesky post text must not be blank')
    const graphemes = [...new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(text)]
    if (text.length > BLUESKY_MAX_TEXT_LENGTH || graphemes.length > BLUESKY_MAX_GRAPHEMES)
        return failure(
            'invalid_content',
            `Bluesky posts take at most ${BLUESKY_MAX_GRAPHEMES} characters`
        )
    const { facets: before, ...record } = post.record
    // A post sent by an old version of Postdot has plain links: they stay plain.
    const plain = !Array.isArray(before) || before.length === 0
    const original = plain ? linksOf(String(record.text ?? '')) : before
    const facets = linksOf(text)
    if (targetsOf(original) !== targetsOf(facets))
        return failure(
            'invalid_content',
            'Bluesky lets the text change, not its links and hashtags. Keep the same ones, in the same order'
        )
    return {
        url: '/xrpc/com.atproto.repo.putRecord',
        method: 'POST',
        headers: {},
        body: {
            repo: post.did,
            collection: 'app.bsky.feed.post',
            rkey: post.rkey,
            swapRecord: post.cid,
            record: { ...record, text, ...(!plain ? { facets } : {}) },
        },
        async confirm(response) {
            const { uri, cid } = await readRemoteEditResponse(response)
            return (
                uri === `at://${post.did}/app.bsky.feed.post/${post.rkey}` &&
                typeof cid === 'string' &&
                cid.length > 0 &&
                cid !== post.cid &&
                post.shown(cid)
            )
        },
        async rejection(response) {
            const { error } = await readRemoteEditResponse(response)
            return error === 'InvalidSwap'
                ? failure(
                      'post_changed',
                      'The Bluesky post changed. Look at it there before editing'
                  )
                : null
        },
    }
}
