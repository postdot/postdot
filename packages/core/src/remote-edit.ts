export interface RemoteEditContent {
    readonly text?: string
    readonly title?: string
    readonly tags?: readonly string[]
    readonly coverUrl?: string | null
    readonly canonicalUrl?: string | null
    readonly series?: string | null
}

export type RemoteEditOutcome =
    | { readonly state: 'updated' }
    | {
          readonly state: 'failed' | 'uncertain'
          readonly code: string
          readonly message: string
      }

export interface RemoteEditRequest {
    readonly url: string
    readonly method: 'PUT' | 'PATCH' | 'POST'
    readonly headers: Readonly<Record<string, string>>
    readonly body: unknown
    readonly confirm: (response: Response) => boolean | Promise<boolean>
    readonly rejection?: (response: Response) => Promise<RemoteEditOutcome | null>
}

export async function readRemoteEditResponse(response: Response): Promise<Record<string, unknown>> {
    const body: unknown = await response.json().catch(() => null)
    return typeof body === 'object' && body !== null && !Array.isArray(body)
        ? (body as Record<string, unknown>)
        : {}
}
