import { INSTAGRAM_OAUTH_PERMISSIONS } from '@postdot/instagram'

import type { ProviderSetupDeclaration } from '../setup/types'

export const instagramSetup = {
    providerId: 'instagram',
    // The Instagram app is Meta's, and the graph host is what a connection has
    // to reach, so the test proves egress and the address without a grant.
    probe: {
        mode: 'reachability',
        method: 'GET',
        url: 'https://graph.instagram.com/',
        credentials: 'none',
        grantType: null,
    },
    credential: 'application',
    callbackPath: '/api/oauth/instagram/callback',
    scopes: INSTAGRAM_OAUTH_PERMISSIONS,
    review: 'conditional',
    guide: 'instagram',
} as const satisfies ProviderSetupDeclaration
