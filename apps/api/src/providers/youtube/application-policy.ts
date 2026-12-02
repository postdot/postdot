import { requireNonBlank, type ProviderApplicationPolicy } from '@postdot/core'

export const youtubeApplicationPolicy = {
    id: 'youtube',
    normalize(input, options) {
        if (input.clientMetadataUrl != null || input.handleResolver != null) {
            throw new Error('YouTube application configuration uses a Google web client')
        }
        return {
            clientId: requireNonBlank(input.clientId ?? '', 'clientId'),
            clientMetadataUrl: null,
            handleResolver: null,
            clientSecret:
                input.clientSecret === undefined && options.preserveMissingSecret === true
                    ? null
                    : requireNonBlank(input.clientSecret ?? '', 'clientSecret'),
        }
    },
    oauthMode: () => null,
} as const satisfies ProviderApplicationPolicy<'youtube'>
