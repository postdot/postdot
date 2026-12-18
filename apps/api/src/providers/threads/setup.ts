import { THREADS_OAUTH_SCOPES } from '@postdot/threads'

import type { ProviderSetupDeclaration } from '../setup/types'

export const threadsSetup = {
    providerId: 'threads',
    probe: {
        mode: 'reachability',
        method: 'GET',
        url: 'https://graph.threads.net/',
        credentials: 'none',
        grantType: null,
    },
    credential: 'token',
    callbackPath: null,
    scopes: THREADS_OAUTH_SCOPES,
    review: 'none',
    guide: 'threads',
} as const satisfies ProviderSetupDeclaration
