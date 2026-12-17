import { pinterestPublishingScopes } from '@postdot/pinterest'

import type { ProviderSetupDeclaration } from '../setup/types'

export const pinterestSetup = {
    providerId: 'pinterest',
    credential: 'token',
    callbackPath: null,
    scopes: pinterestPublishingScopes,
    review: 'none',
    guide: 'pinterest',
} as const satisfies ProviderSetupDeclaration
