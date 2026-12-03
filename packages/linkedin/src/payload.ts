import type { LinkedInDestination } from './contract'

export interface LinkedInTextPostPayload {
    readonly author: string
    readonly commentary: string
    readonly visibility: 'PUBLIC'
    readonly distribution: {
        readonly feedDistribution: 'MAIN_FEED'
        readonly targetEntities: readonly []
        readonly thirdPartyDistributionChannels: readonly []
    }
    readonly lifecycleState: 'PUBLISHED'
    readonly isReshareDisabledByAuthor: false
    readonly reshareContext?: { readonly parent: string }
}

export interface LinkedInImagePostPayload {
    readonly author: string
    readonly commentary: string
    readonly visibility: 'PUBLIC'
    readonly distribution: {
        readonly feedDistribution: 'MAIN_FEED'
        readonly targetEntities: readonly []
        readonly thirdPartyDistributionChannels: readonly []
    }
    readonly content: {
        readonly media: {
            readonly id: string
            readonly altText?: string
        }
    }
    readonly lifecycleState: 'PUBLISHED'
    readonly isReshareDisabledByAuthor: false
}

export function createLinkedInTextPostPayload(input: {
    readonly destination: LinkedInDestination
    readonly commentary: string
    readonly quoteUrn?: string
}): LinkedInTextPostPayload {
    return {
        author: createLinkedInDestinationUrn(input.destination),
        commentary: input.commentary,
        visibility: 'PUBLIC',
        distribution: {
            feedDistribution: 'MAIN_FEED',
            targetEntities: [],
            thirdPartyDistributionChannels: [],
        },
        lifecycleState: 'PUBLISHED',
        isReshareDisabledByAuthor: false,
        ...(input.quoteUrn ? { reshareContext: { parent: input.quoteUrn } } : {}),
    }
}

export function createLinkedInImagePostPayload(input: {
    readonly destination: LinkedInDestination
    readonly commentary: string
    readonly imageId: string
    readonly accessibilityText?: string | null
}): LinkedInImagePostPayload {
    const accessibilityText = input.accessibilityText?.trim()

    return {
        author: createLinkedInDestinationUrn(input.destination),
        commentary: input.commentary,
        visibility: 'PUBLIC',
        distribution: {
            feedDistribution: 'MAIN_FEED',
            targetEntities: [],
            thirdPartyDistributionChannels: [],
        },
        content: {
            media:
                accessibilityText === undefined || accessibilityText.length === 0
                    ? { id: input.imageId }
                    : { id: input.imageId, altText: accessibilityText },
        },
        lifecycleState: 'PUBLISHED',
        isReshareDisabledByAuthor: false,
    }
}

export function createLinkedInDestinationUrn(destination: LinkedInDestination): string {
    return `urn:li:${destination.type === 'member' ? 'person' : 'organization'}:${destination.id}`
}

export function createLinkedInImagesPostPayload(input: {
    readonly destination: LinkedInDestination
    readonly commentary: string
    readonly images: readonly {
        readonly imageId: string
        readonly accessibilityText?: string | null
    }[]
}) {
    return {
        ...createLinkedInTextPostPayload(input),
        content: {
            multiImage: {
                images: input.images.map(image => {
                    const altText = image.accessibilityText?.trim()
                    return altText
                        ? { id: image.imageId.trim(), altText }
                        : { id: image.imageId.trim() }
                }),
            },
        },
    }
}
