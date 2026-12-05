import { describe, expect, test } from 'bun:test'

import {
    detectStructuredText,
    plainStructuredText,
    profileSupportsThread,
    proposeStructuredSplit,
} from './structured-text'

const ownerPost = `[Post 1/3 - attach cover.png]
Most social schedulers glue an "AI rewrite" button onto a text box.

In alpha.14, I built a real agentic interface right into Studio:
- Connect OpenAI, Anthropic or any compatible server
- Draft, schedule, or cancel by chatting

[Post 2/3]
The hard part isn't connecting a model. It's making sure an agent doesn't silently mess up a live queue.

[Post 3/3]
Same Docker image, from one container to several replicas.

Still alpha. Links in reply.

[Reply]
Docs & install: https://postdot.app/docs/installation/
Release: https://github.com/postdot/postdot/releases/tag/v0.1.0-alpha.14

---

[Quote-tweet from Hakim's personal X account]
Big milestone on Postdot: you can now connect your own model providers inside Studio.`

describe('detectStructuredText', () => {
    test('splits the thread, the reply and the quote of a realistic agent post', () => {
        const detection = detectStructuredText(ownerPost)
        expect(detection).not.toBeNull()
        expect(detection!.messages.map(message => message.text)).toEqual([
            'Most social schedulers glue an "AI rewrite" button onto a text box.\n\nIn alpha.14, I built a real agentic interface right into Studio:\n- Connect OpenAI, Anthropic or any compatible server\n- Draft, schedule, or cancel by chatting',
            "The hard part isn't connecting a model. It's making sure an agent doesn't silently mess up a live queue.",
            'Same Docker image, from one container to several replicas.\n\nStill alpha. Links in reply.',
        ])
        expect(detection!.messages[0]!.note).toBe('attach cover.png')
        expect(detection!.reply).toBe(
            'Docs & install: https://postdot.app/docs/installation/\nRelease: https://github.com/postdot/postdot/releases/tag/v0.1.0-alpha.14'
        )
        expect(detection!.quotes).toEqual([
            {
                label: "Quote-tweet from Hakim's personal X account",
                text: 'Big milestone on Postdot: you can now connect your own model providers inside Studio.',
            },
        ])
    })

    test('reads other numbering styles', () => {
        expect(
            detectStructuredText('1/ Why we self-host\n\n2/ It is cheaper\n\n3/ It is ours')!
                .messages
        ).toHaveLength(3)
        expect(
            detectStructuredText('Tweet 1/2: First\n---\nTweet 2/2: Second')!.messages.map(
                message => message.text
            )
        ).toEqual(['First', 'Second'])
        expect(detectStructuredText('(1/2) First\n\n(2/2) Second')!.messages).toHaveLength(2)
        expect(
            detectStructuredText('[Post 1/2] First line\n[Post 2/2] Second line')!.messages
        ).toHaveLength(2)
    })

    test('reads a single message followed by a reply', () => {
        const detection = detectStructuredText('We shipped.\n\n[Reply]\nhttps://example.com')
        expect(detection!.messages.map(message => message.text)).toEqual(['We shipped.'])
        expect(detection!.reply).toBe('https://example.com')
    })

    const ordinary = {
        recipe: '1/2 cup flour\n2/3 cup sugar\n1/4 teaspoon salt',
        recipeWithBlankLines: 'Mix:\n\n1/2 cup flour\n\n2/3 cup sugar',
        dates: 'Doors open 1/3/2026.\n\n2/3/2026 is the second show.',
        footnotes: 'Measured twice [1].\n\n[1] https://example.com\n\n[2] https://example.org',
        markdownRule: 'First idea\n\n---\n\nSecond idea\n\n---\n\nThird idea',
        mentionOfReply: 'Reply to this post with your favourite feature.',
        inlineMarker: 'Our guide explains how [Post 1/3] style markers confuse readers.',
        singlePart: '[Post 1/1]\nJust one announcement.',
        gap: '[Post 1/3]\nOne\n\n[Post 3/3]\nThree',
        mixedTotals: '1/2 Today\n\n2/5 Tomorrow',
        scores: 'Final score\n\n1/2 at half time\n\n3/4 at the end',
        ratio: '9/10 people agree.\n\n10/10 would recommend.',
        markdownLinks:
            'Read the series:\n\n[Part 1](https://example.com/1)\n\n[Part 2](https://example.com/2)',
        markdownQuoteLink: 'New today.\n\n[Quote of the day](https://example.com) is up.',
        codeFence: 'Avoid this:\n\n```\n[Post 1/2] One\n\n[Post 2/2] Two\n[Reply] Three\n```',
    }
    for (const [name, text] of Object.entries(ordinary))
        test(`leaves ordinary text alone: ${name}`, () => {
            expect(detectStructuredText(text)).toBeNull()
        })
})

test('stays linear on a long unclosed marker', () => {
    const started = performance.now()
    detectStructuredText(`[Post 1/2 - ${' '.repeat(100_000)}`)
    detectStructuredText(`[Post 1/2${' '.repeat(100_000)}`)
    expect(performance.now() - started).toBeLessThan(1000)
})

describe('proposeStructuredSplit', () => {
    const detection = detectStructuredText(ownerPost)!

    test('puts the reply in the first comment when the channel has one', () => {
        const proposal = proposeStructuredSplit(detection, { thread: true, firstComment: true })!
        expect(proposal.messages).toHaveLength(3)
        expect(proposal.firstComment).toContain('Docs & install')
        expect(proposal.separatePosts).toHaveLength(1)
    })

    test('ends the thread with the reply otherwise', () => {
        const proposal = proposeStructuredSplit(detection, { thread: true, firstComment: false })!
        expect(proposal.messages).toHaveLength(4)
        expect(proposal.firstComment).toBeNull()
    })

    test('proposes nothing for a channel without threads', () => {
        expect(proposeStructuredSplit(detection, { thread: false, firstComment: true })).toBeNull()
    })
})

test('plainStructuredText keeps the parts and the reply, without markers or quotes', () => {
    const plain = plainStructuredText(detectStructuredText(ownerPost)!)
    expect(plain).toStartWith('Most social schedulers glue')
    expect(plain).toContain('Still alpha. Links in reply.\n\nDocs & install:')
    expect(plain).not.toContain('[Post')
    expect(plain).not.toContain('[Reply]')
    expect(plain).not.toContain('Big milestone')
    expect(detectStructuredText(plain)).toBeNull()
})

test('profileSupportsThread reads the content schema', () => {
    expect(profileSupportsThread({ contentSchema: { properties: { thread: {} } } })).toBe(true)
    expect(profileSupportsThread({ contentSchema: { properties: { text: {} } } })).toBe(false)
    expect(profileSupportsThread({ contentSchema: null })).toBe(false)
})
