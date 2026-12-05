import { createSign, generateKeyPairSync, randomUUID } from 'node:crypto'
import { createServer, type IncomingMessage, type Server } from 'node:http'

/** The person the fake provider signs in, changeable between sign-ins. */
export interface FakeOidcUser {
    readonly sub: string
    readonly email: string
    readonly name: string
    readonly emailVerified?: boolean
}

export interface FakeOidcProvider {
    readonly issuer: string
    readonly clientId: string
    readonly clientSecret: string
    setUser(user: FakeOidcUser): void
    close(): Promise<void>
}

function base64Url(value: Buffer | string): string {
    return Buffer.from(value).toString('base64url')
}

async function readBody(request: IncomingMessage): Promise<string> {
    const chunks: Buffer[] = []
    for await (const chunk of request) chunks.push(chunk as Buffer)
    return Buffer.concat(chunks).toString('utf8')
}

/**
 * A minimal OpenID Connect provider for tests: discovery, an authorization endpoint that
 * signs the current user in at once, a token endpoint issuing RS256 ID tokens, user info
 * and JWKS. Never use it outside tests: it checks nothing beyond the client secret.
 */
export async function startFakeOidcProvider(
    options: { readonly host?: string; readonly logout?: boolean } = {}
): Promise<FakeOidcProvider> {
    const host = options.host ?? '127.0.0.1'
    const clientId = 'postdot-test-client'
    const clientSecret = 'postdot-test-client-secret'
    const keyId = randomUUID()
    const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
    const jwk = { ...publicKey.export({ format: 'jwk' }), kid: keyId, alg: 'RS256', use: 'sig' }
    let user: FakeOidcUser = { sub: 'user-1', email: 'person@example.test', name: 'Person' }
    const codes = new Map<string, { readonly nonce?: string; readonly user: FakeOidcUser }>()
    const logoutHints = new Set<string>()
    let issuer = ''

    const sign = (claims: Record<string, unknown>) => {
        const header = base64Url(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid: keyId }))
        const payload = base64Url(JSON.stringify(claims))
        const signature = createSign('RSA-SHA256').update(`${header}.${payload}`).sign(privateKey)
        return `${header}.${payload}.${base64Url(signature)}`
    }

    const server: Server = createServer((request, response) => {
        void (async () => {
            const url = new URL(request.url ?? '/', issuer)
            const json = (status: number, body: unknown) => {
                response.writeHead(status, { 'content-type': 'application/json' })
                response.end(JSON.stringify(body))
            }
            if (url.pathname === '/.well-known/openid-configuration') {
                return json(200, {
                    issuer,
                    authorization_endpoint: `${issuer}/authorize`,
                    token_endpoint: `${issuer}/token`,
                    userinfo_endpoint: `${issuer}/userinfo`,
                    ...(options.logout === false
                        ? {}
                        : { end_session_endpoint: `${issuer}/logout` }),
                    jwks_uri: `${issuer}/jwks`,
                    response_types_supported: ['code'],
                    subject_types_supported: ['public'],
                    id_token_signing_alg_values_supported: ['RS256'],
                    scopes_supported: ['openid', 'email', 'profile'],
                    token_endpoint_auth_methods_supported: [
                        'client_secret_basic',
                        'client_secret_post',
                    ],
                    code_challenge_methods_supported: ['S256'],
                })
            }
            if (url.pathname === '/logout') {
                const hint = url.searchParams.get('id_token_hint')
                return hint && logoutHints.delete(hint)
                    ? json(200, { signedOut: true })
                    : json(400, { error: 'invalid_id_token_hint' })
            }
            if (url.pathname === '/jwks') return json(200, { keys: [jwk] })
            if (url.pathname === '/authorize') {
                const redirectUri = url.searchParams.get('redirect_uri')
                if (url.searchParams.get('client_id') !== clientId || redirectUri === null) {
                    return json(400, { error: 'invalid_request' })
                }
                const code = randomUUID()
                const nonce = url.searchParams.get('nonce') ?? undefined
                codes.set(code, { ...(nonce === undefined ? {} : { nonce }), user })
                const target = new URL(redirectUri)
                target.searchParams.set('code', code)
                const state = url.searchParams.get('state')
                if (state !== null) target.searchParams.set('state', state)
                target.searchParams.set('iss', issuer)
                response.writeHead(302, { location: target.href })
                return response.end()
            }
            if (url.pathname === '/token' && request.method === 'POST') {
                const form = new URLSearchParams(await readBody(request))
                const basic = request.headers.authorization?.replace(/^Basic\s+/iu, '')
                const [basicId, basicSecret] = basic
                    ? Buffer.from(basic, 'base64')
                          .toString('utf8')
                          .split(':')
                          .map(decodeURIComponent)
                    : [form.get('client_id'), form.get('client_secret')]
                if (basicId !== clientId || basicSecret !== clientSecret) {
                    return json(401, { error: 'invalid_client' })
                }
                const grant = codes.get(form.get('code') ?? '')
                if (grant === undefined) return json(400, { error: 'invalid_grant' })
                codes.delete(form.get('code') ?? '')
                const now = Math.floor(Date.now() / 1000)
                const idToken = sign({
                    iss: issuer,
                    sub: grant.user.sub,
                    aud: clientId,
                    iat: now,
                    exp: now + 300,
                    ...(grant.nonce === undefined ? {} : { nonce: grant.nonce }),
                    email: grant.user.email,
                    email_verified: grant.user.emailVerified ?? true,
                    name: grant.user.name,
                })
                logoutHints.add(idToken)
                return json(200, {
                    access_token: `access-${grant.user.sub}`,
                    refresh_token: `refresh-${grant.user.sub}`,
                    token_type: 'Bearer',
                    expires_in: 3600,
                    id_token: idToken,
                })
            }
            if (url.pathname === '/userinfo') {
                const token = request.headers.authorization?.replace(/^Bearer\s+/iu, '') ?? ''
                if (!token.startsWith('access-')) return json(401, { error: 'invalid_token' })
                return json(200, {
                    sub: user.sub,
                    email: user.email,
                    email_verified: user.emailVerified ?? true,
                    name: user.name,
                })
            }
            return json(404, { error: 'not_found' })
        })().catch(() => {
            response.writeHead(500)
            response.end()
        })
    })
    await new Promise<void>(resolve => server.listen(0, host, resolve))
    const address = server.address()
    if (address === null || typeof address === 'string') throw new Error('No provider port')
    issuer = `http://${host}:${address.port}`

    return {
        issuer,
        clientId,
        clientSecret,
        setUser(next) {
            user = next
        },
        close: () =>
            new Promise<void>((resolve, reject) =>
                server.close(error => (error ? reject(error) : resolve()))
            ),
    }
}
