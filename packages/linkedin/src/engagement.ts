import { pinFailure, readPinResponse, type PinFetcher, type PinRequest } from '@postdot/core'

import {
    LINKEDIN_API_BASE_URL,
    LINKEDIN_DEFAULT_API_VERSION,
    LINKEDIN_RESTLI_PROTOCOL_VERSION,
} from './contract'

export const linkedinReactionScope = (type: 'member' | 'organization') =>
    type === 'member' ? 'w_member_social_feed' : 'w_organization_social_feed'

export function linkedinReaction(actor: string, root: string, token: string, readable: boolean) {
    const reactions = `${LINKEDIN_API_BASE_URL}/rest/reactions`
    const reaction = `${reactions}/(actor:${encodeURIComponent(actor)},entity:${encodeURIComponent(root)})`
    const headers = {
        authorization: `Bearer ${token}`,
        'linkedin-version': LINKEDIN_DEFAULT_API_VERSION,
        'x-restli-protocol-version': LINKEDIN_RESTLI_PROTOCOL_VERSION,
    }
    return {
        async read(fetcher: PinFetcher) {
            if (!readable) return undefined
            const response = await fetcher(reaction, { headers, redirect: 'manual' })
            if (response.status === 404) return false
            if (response.status === 429)
                return pinFailure(
                    'rate_limited',
                    'The platform is limiting requests. Try again later'
                )
            if (!response.ok) return undefined
            const data = await readPinResponse(response)
            // Treat an existing reaction as active so an add never overwrites it.
            return typeof data.reactionType === 'string' ? true : undefined
        },
        request(active: boolean): PinRequest {
            return {
                url: active ? `${reactions}?actor=${encodeURIComponent(actor)}` : reaction,
                method: active ? 'POST' : 'DELETE',
                headers,
                body: active ? { root, reactionType: 'LIKE' } : undefined,
                observe: response =>
                    response.status === (active ? 201 : 204) ? active : undefined,
            }
        },
    }
}
