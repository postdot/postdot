import type { PostdotAuth } from '@postdot/auth'

export function assistantUnauthorized() {
    return Response.json(
        { error: { code: 'unauthorized', message: 'Sign in to use the assistant' } },
        { status: 401 }
    )
}

export async function assistantUserId(auth: PostdotAuth, request: Request): Promise<string | null> {
    const { headers } = request
    if (!headers.has('cookie') || headers.has('authorization') || headers.has('x-api-key'))
        return null
    const session = await auth.api.getSession({ headers: request.headers })
    return session?.user.id ?? null
}
