import { THREADS_OAUTH_SCOPES } from '@postdot/threads'

import type { ProviderSetupDeclaration } from '../setup/types'

export const threadsSetup = {
    providerId: 'threads',
    credential: 'token',
    callbackPath: null,
    scopes: THREADS_OAUTH_SCOPES,
    review: 'none',
    guide: 'threads',
} as const satisfies ProviderSetupDeclaration
