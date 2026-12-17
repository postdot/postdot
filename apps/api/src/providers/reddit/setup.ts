import { REDDIT_DEFAULT_SCOPES } from '@postdot/reddit'

import type { ProviderSetupDeclaration } from '../setup/types'

export const redditSetup = {
    providerId: 'reddit',
    probe: {
        mode: 'credentials',
        method: 'POST',
        url: 'https://www.reddit.com/api/v1/access_token',
        credentials: 'basic',
        grantType: 'client_credentials',
    },
    credential: 'token',
    callbackPath: null,
    scopes: REDDIT_DEFAULT_SCOPES,
    review: 'none',
    guide: 'reddit',
} as const satisfies ProviderSetupDeclaration
