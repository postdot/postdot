import { expect, test } from 'bun:test'

import { linkedinReaction } from './engagement'

test('uses encoded actor and entity identifiers with the Reactions API', async () => {
    const session = linkedinReaction('urn:li:person:owner', 'urn:li:share:100', 'fixture', true)
    expect(await session.read(async () => new Response(null, { status: 404 }))).toBe(false)
    expect(session.request(true)).toMatchObject({
        method: 'POST',
        url: 'https://api.linkedin.com/rest/reactions?actor=urn%3Ali%3Aperson%3Aowner',
        body: { root: 'urn:li:share:100', reactionType: 'LIKE' },
    })
    expect(session.request(false)).toMatchObject({
        method: 'DELETE',
        url: 'https://api.linkedin.com/rest/reactions/(actor:urn%3Ali%3Aperson%3Aowner,entity:urn%3Ali%3Ashare%3A100)',
    })
})
