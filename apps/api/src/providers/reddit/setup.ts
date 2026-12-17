import { REDDIT_DEFAULT_SCOPES } from '@postdot/reddit'

import type { ProviderSetupDeclaration } from '../setup/types'

export const redditSetup = {
    providerId: 'reddit',
    credential: 'token',
    callbackPath: null,
    scopes: REDDIT_DEFAULT_SCOPES,
    review: 'none',
    guide: 'reddit',
} as const satisfies ProviderSetupDeclaration
