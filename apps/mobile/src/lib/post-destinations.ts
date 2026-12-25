import type { PostdotClient } from '@postdot/client'

import {
    addPostDestinations,
    getPublicationEditor,
    isCadenceConflict,
    promotePublicationDraft,
    type CadenceConflictError,
} from './api'
import type { PostEditPublication, SourcePostLike } from './compose-edit'
import type { Delivery } from './delivery'
import { profileDefinition } from './publication-detail'

export type DeliveryOf = (channelId: string) => Delivery

/** A publication as the composer edits it: its draft, and the profile it was written for. */
export async function editPublication(
    client: PostdotClient,
    projectId: string,
    publication: Pick<PostEditPublication, 'id' | 'channelId' | 'state' | 'scheduledAt'>
): Promise<PostEditPublication> {
    const { id, channelId, state, scheduledAt } = publication
    const editor = await getPublicationEditor(client, projectId, id).catch(() => null)
    return {
        id,
        channelId,
        state,
        scheduledAt,
        draftRevision: editor?.draft.revision ?? 1,
        content: editor?.draft.content ?? null,
        profile: editor === null ? null : profileDefinition(editor),
    }
}

/** Gives the post a draft on more channels, ready to be written like the others. */
export async function addDestinations(
    client: PostdotClient,
    projectId: string,
    post: SourcePostLike,
    channelIds: readonly string[],
    deliveryOf: DeliveryOf
): Promise<{
    readonly post: SourcePostLike
    readonly publications: readonly PostEditPublication[]
}> {
    const added = await addPostDestinations(client, projectId, post.id, {
        expectedSourceRevision: post.sourceRevision,
        publications: channelIds.map(channelId => ({
            channelId,
            deliveryMode: deliveryOf(channelId),
        })),
    })
    const wanted = new Set(channelIds)
    return {
        post: added.post,
        publications: await Promise.all(
            added.publications
                .filter(({ channelId }) => wanted.has(channelId))
                .map(publication => editPublication(client, projectId, publication))
        ),
    }
}

/** Sent by the server and left out of the client's publication summary. */
function updatedAt(publication: object): number {
    const { updatedAt: at } = publication as { readonly updatedAt?: unknown }
    return typeof at === 'number' ? at : 0
}

/** The keys of an object say the same in any order. */
const sorted = (value: unknown): unknown =>
    Array.isArray(value)
        ? value.map(sorted)
        : typeof value === 'object' && value !== null
          ? Object.fromEntries(
                Object.entries(value)
                    .sort(([one], [two]) => (one < two ? -1 : 1))
                    .map(([key, part]) => [key, sorted(part)])
            )
          : value

/** Whether the saved text is not yet the one that waits for its time. */
function waitsToChange({
    draft,
    selectedTarget,
}: Awaited<ReturnType<typeof getPublicationEditor>>): boolean {
    return (
        selectedTarget === null ||
        JSON.stringify(sorted(draft.content)) !== JSON.stringify(sorted(selectedTarget.content))
    )
}

export interface DraftToSchedule {
    readonly id: string
    readonly channelId: string
    /** Its new time; absent for a post that keeps its time and takes the text just saved. */
    readonly scheduledAt?: number
    /** A planned post keeps waiting for its confirmation at the new time. */
    readonly planned: boolean
}

/**
 * Makes what was saved what will be published. Saving a text changes a draft beside the version
 * that waits for its time, so each one is promoted at its current revision, with a new time or
 * at the one it has. A waiting version that already says the same is left alone. When a channel's cadence objects, the
 * drafts not scheduled yet are handed back, to go on once the person agrees.
 */
export async function scheduleDrafts(
    client: PostdotClient,
    projectId: string,
    drafts: readonly DraftToSchedule[],
    deliveryOf: DeliveryOf,
    cadenceConfirmation?: string
): Promise<{
    readonly conflict: CadenceConflictError
    readonly left: readonly DraftToSchedule[]
} | null> {
    for (const [index, draft] of drafts.entries()) {
        const editor = await getPublicationEditor(client, projectId, draft.id)
        if (draft.scheduledAt === undefined && !waitsToChange(editor)) continue
        try {
            await promotePublicationDraft(client, projectId, draft.id, {
                expectedRevision: editor.draft.revision ?? 1,
                ...(draft.scheduledAt === undefined
                    ? {}
                    : {
                          scheduledAt: draft.scheduledAt,
                          deliveryMode: deliveryOf(draft.channelId),
                          // The server changes how a post is published only for whoever saw it
                          // as it is.
                          expectedPublicationUpdatedAt: updatedAt(editor.publication),
                      }),
                ...(draft.planned ? { planned: true } : {}),
                // The agreement was given for the draft that asked for it.
                ...(cadenceConfirmation !== undefined && index === 0
                    ? { cadenceConfirmation }
                    : {}),
            })
        } catch (caught) {
            if (isCadenceConflict(caught)) return { conflict: caught, left: drafts.slice(index) }
            throw caught
        }
    }
    return null
}
