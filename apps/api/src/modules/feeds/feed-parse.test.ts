import { describe, expect, it } from 'bun:test'

import { feedParseLimits, FeedParseError, looksLikeFeed, parseFeed } from './feed-parse'

const rss = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0">
  <channel>
    <title>Studio notes</title>
    <item>
      <title>First post</title>
      <link>https://example.com/first</link>
      <guid isPermaLink="false">post-1</guid>
      <description>&lt;p&gt;Hello &lt;b&gt;world&lt;/b&gt;&lt;/p&gt;</description>
      <pubDate>Tue, 01 Apr 2025 10:00:00 GMT</pubDate>
    </item>
    <item>
      <title>Second post</title>
      <link>https://example.com/second</link>
      <description>Plain summary</description>
    </item>
  </channel>
</rss>`

const atom = `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title>Design log</title>
  <entry>
    <title>Atom entry</title>
    <id>tag:example.com,2025:entry-1</id>
    <link rel="alternate" href="https://example.com/atom-entry"/>
    <summary>An atom summary</summary>
    <updated>2025-04-02T09:30:00Z</updated>
  </entry>
</feed>`

function parseError(document: string): FeedParseError {
    try {
        parseFeed(document)
    } catch (error) {
        if (error instanceof FeedParseError) return error
        throw error
    }
    throw new Error('the document parsed but was expected to fail')
}

describe('feed parsing', () => {
    it('reads RSS 2.0 items with their text and date', () => {
        const feed = parseFeed(rss)
        expect(feed.title).toBe('Studio notes')
        expect(feed.items).toHaveLength(2)
        expect(feed.items[0]).toMatchObject({
            guid: 'post-1',
            link: 'https://example.com/first',
            title: 'First post',
            summary: 'Hello world',
            publishedAt: Date.UTC(2025, 3, 1, 10, 0, 0),
        })
        // No date means no date: the item is never dated with the poll time.
        expect(feed.items[1]).toMatchObject({
            guid: 'https://example.com/second',
            summary: 'Plain summary',
            publishedAt: null,
        })
    })

    it('reads Atom entries, taking the alternate link and the id as the guid', () => {
        const feed = parseFeed(atom)
        expect(feed.title).toBe('Design log')
        expect(feed.items).toHaveLength(1)
        expect(feed.items[0]).toMatchObject({
            guid: 'tag:example.com,2025:entry-1',
            link: 'https://example.com/atom-entry',
            title: 'Atom entry',
            summary: 'An atom summary',
            publishedAt: Date.UTC(2025, 3, 2, 9, 30, 0),
        })
    })

    it('refuses a document that is not XML at all', () => {
        expect(parseError('<html><body>Not found</body></html>').code).toBe('not_a_feed')
        expect(parseError('not xml').code).toBe('malformed')
        expect(parseError('   ').code).toBe('malformed')
    })

    it('reads a feed that carries no item yet, without inventing one', () => {
        const feed = parseFeed('<rss version="2.0"><channel><title>Empty</title></channel></rss>')
        expect(feed).toEqual({ title: 'Empty', items: [] })
    })

    it('keeps markup out of the text it stores', () => {
        const feed = parseFeed(
            '<rss><channel><item><title>&lt;b&gt;Bold&lt;/b&gt; title</title><link>https://example.com/x</link><description><![CDATA[<p>One</p><script>alert(1)</script>]]></description></item></channel></rss>'
        )
        expect(feed.items[0]?.title).toBe('Bold title')
        expect(feed.items[0]?.summary).toBe('One')
        expect(feed.items[0]?.summary).not.toContain('<')
    })

    it('stops at the item limit so a huge document cannot fill the queue', () => {
        const items = Array.from(
            { length: 260 },
            (_unused, index) =>
                `<item><title>Item ${index}</title><link>https://example.com/${index}</link></item>`
        ).join('')
        expect(parseFeed(`<rss><channel>${items}</channel></rss>`).items).toHaveLength(200)
    })

    it('refuses a document nested past the depth the text walk can survive', () => {
        const deep = `<b>${'<b>'.repeat(feedParseLimits.maxDepth + 10)}x</b>`
        const document = `<rss version="2.0"><channel><item><title>Deep</title><link>https://example.com/deep</link><description>${deep}</description></item></channel></rss>`
        expect(parseError(document).code).toBe('too_deep')
    })

    it('refuses a document longer than the size the fetch cap allows', () => {
        const document = `<rss version="2.0"><channel><!--${'x'.repeat(feedParseLimits.maxDocumentLength)}</channel></rss>`
        expect(parseError(document).code).toBe('too_large')
    })

    it('refuses a document with more elements than the item work can hold', () => {
        const padding = '<x/>'.repeat(feedParseLimits.maxNodes)
        const document = `<rss version="2.0"><channel>${padding}</channel></rss>`
        expect(parseError(document).code).toBe('too_large')
    })

    it('clips an overlong link and guid instead of storing the whole field', () => {
        const longLink = `https://example.com/${'a'.repeat(feedParseLimits.maxLinkLength)}`
        const feed = parseFeed(
            `<rss version="2.0"><channel><item><title>Long</title><link>${longLink}</link><guid>${'g'.repeat(feedParseLimits.maxGuidLength + 500)}</guid></item></channel></rss>`
        )
        expect(feed.items[0]?.link).toHaveLength(feedParseLimits.maxLinkLength)
        expect(feed.items[0]?.guid).toHaveLength(feedParseLimits.maxGuidLength)
    })

    it('accepts the content types a real feed is served with', () => {
        expect(looksLikeFeed('application/rss+xml', '')).toBe(true)
        expect(looksLikeFeed('application/atom+xml; charset=utf-8', '')).toBe(true)
        expect(looksLikeFeed('text/xml', '<?xml version="1.0"?><rss><channel/></rss>')).toBe(true)
        expect(looksLikeFeed('text/html', '<html></html>')).toBe(false)
        expect(looksLikeFeed('application/json', '{"items":[]}')).toBe(false)
    })
})
