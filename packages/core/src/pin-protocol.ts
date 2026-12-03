import type { RemotePinOutcome } from './remote-pin'

export type PinFailure = Extract<RemotePinOutcome, { code: string }>
export type PinFetcher = (url: string, init?: RequestInit) => Promise<Response>

export interface PinRequest {
    readonly url: string
    readonly method: 'PUT' | 'DELETE' | 'POST'
    readonly headers?: Readonly<Record<string, string>>
    readonly body?: Record<string, unknown>
    readonly reference?: () => string | null
    readonly observe: (response: Response) => Promise<boolean | undefined> | boolean | undefined
    readonly reject?: (response: Response) => Promise<PinFailure | undefined>
}

export function pinFailure(code: string, message: string): PinFailure {
    return { state: 'failed', code, message }
}

export function pinPermissionDenied(message: string): PinFailure {
    return pinFailure('pin_permission_required', message)
}

export async function readPinResponse(response: Response): Promise<Record<string, unknown>> {
    const body: unknown = await response.json().catch(() => null)
    return typeof body === 'object' && body !== null && !Array.isArray(body)
        ? (body as Record<string, unknown>)
        : {}
}
