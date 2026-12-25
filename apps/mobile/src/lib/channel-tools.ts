import type { PostdotClient, ProjectChannelSet, ProjectSignature } from '@postdot/client'

import { MobileApiError, parseApiError, unwrap } from './api'
import { studioKey, type StudioMessageKey } from './studio-messages'

/** The named groups of channels and the signatures of a project, which the composer offers. */

export type KeptSet = ProjectChannelSet & { readonly revision: number }
export type KeptSignature = ProjectSignature & { readonly revision: number }

export interface SetInput {
    readonly name: string
    readonly channelIds: readonly string[]
}

export interface SignatureInput {
    readonly text: string
    readonly isDefault: boolean
}

export interface ChannelTools {
    readonly sets: readonly KeptSet[]
    readonly canSet: boolean
    readonly signatures: readonly KeptSignature[]
    readonly canSign: boolean
}

interface Answer<T> {
    readonly data: T | null
    readonly error: unknown
    readonly status: number
}

interface Entry<Input> {
    patch(body: Input & { readonly revision: number }): Promise<Answer<unknown>>
    delete(
        body: undefined,
        options: { readonly query: { readonly revision: number } }
    ): Promise<Answer<unknown>>
}

/** The routes the shared client type leaves out, as the server declares them. */
interface ToolRoutes {
    readonly 'channel-sets': ((args: { readonly setId: string }) => Entry<SetInput>) & {
        get(): Promise<
            Answer<{ readonly channelSets: readonly KeptSet[]; readonly canManage: boolean }>
        >
        post(body: SetInput): Promise<Answer<unknown>>
    }
    readonly signatures: ((args: { readonly signatureId: string }) => Entry<SignatureInput>) & {
        get(): Promise<
            Answer<{ readonly signatures: readonly KeptSignature[]; readonly canManage: boolean }>
        >
        post(body: SignatureInput): Promise<Answer<unknown>>
    }
}

const routes = (client: PostdotClient, projectId: string) =>
    client.api.projects({ projectId }) as unknown as ToolRoutes

function settled({ error, status }: Answer<unknown>): void {
    if (error !== null) throw parseApiError(status, error)
}

export async function readChannelTools(
    client: PostdotClient,
    projectId: string
): Promise<ChannelTools> {
    const project = routes(client, projectId)
    const [sets, signatures] = await Promise.all([
        project['channel-sets'].get().then(unwrap),
        project.signatures.get().then(unwrap),
    ])
    return {
        sets: sets.channelSets,
        canSet: sets.canManage,
        signatures: signatures.signatures,
        canSign: signatures.canManage,
    }
}

export async function saveSet(
    client: PostdotClient,
    projectId: string,
    input: SetInput,
    changed: Pick<KeptSet, 'id' | 'revision'> | null
) {
    const route = routes(client, projectId)['channel-sets']
    settled(
        await (changed === null
            ? route.post(input)
            : route({ setId: changed.id }).patch({ ...input, revision: changed.revision }))
    )
}

export async function deleteSet(
    client: PostdotClient,
    projectId: string,
    { id, revision }: KeptSet
) {
    settled(
        await routes(client, projectId)
            ['channel-sets']({ setId: id })
            .delete(undefined, { query: { revision } })
    )
}

export async function saveSignature(
    client: PostdotClient,
    projectId: string,
    input: SignatureInput,
    changed: KeptSignature | null
) {
    const route = routes(client, projectId).signatures
    settled(
        await (changed === null
            ? route.post(input)
            : route({ signatureId: changed.id }).patch({ ...input, revision: changed.revision }))
    )
}

export async function deleteSignature(
    client: PostdotClient,
    projectId: string,
    { id, revision }: KeptSignature
) {
    settled(
        await routes(client, projectId)
            .signatures({ signatureId: id })
            .delete(undefined, { query: { revision } })
    )
}

const refusals: Readonly<Record<string, StudioMessageKey>> = {
    channel_sets_full: studioKey('channel_sets_full'),
    channel_set_changed: studioKey('channel_sets_changed'),
    signatures_full: studioKey('signatures_full'),
    signature_changed: studioKey('signatures_changed'),
}

/** Why a set or a signature was not kept, with what to say when the server gave no reason. */
export const toolRefusal = (error: unknown, otherwise: StudioMessageKey): StudioMessageKey =>
    (error instanceof MobileApiError ? refusals[error.code] : undefined) ?? otherwise

/** Every channel a set can hold: those of the project, then those it holds and that left. */
export function setOptions(
    channels: readonly { readonly id: string; readonly name: string }[],
    held: readonly string[]
): readonly { readonly id: string; readonly name: string | null }[] {
    return [
        ...channels,
        ...held
            .filter(id => !channels.some(channel => channel.id === id))
            .map(id => ({ id, name: null })),
    ]
}
