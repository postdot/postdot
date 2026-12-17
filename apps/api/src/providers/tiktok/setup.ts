import { tiktokPublishingScopes } from '@postdot/tiktok'

import type { ProviderSetupDeclaration } from '../setup/types'

export const tiktokSetup = {
    providerId: 'tiktok',
    credential: 'token',
    callbackPath: null,
    scopes: tiktokPublishingScopes,
    // Public posting follows app review, the creator inbox works before it.
    review: 'conditional',
    guide: 'tiktok',
} as const satisfies ProviderSetupDeclaration
