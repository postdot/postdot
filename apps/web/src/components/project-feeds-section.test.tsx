import { describe, expect, test } from 'bun:test'

import { Dialog } from '@postdot/ui/components/dialog'
import { renderToStaticMarkup } from 'react-dom/server'

import {
    feedDisplayName,
    feedErrorMessage,
    ProjectFeedRowItem,
    ProjectFeedsView,
    RemoveFeedDialogContent,
    type ProjectFeedRow,
    type ProjectFeedsData,
} from './project-feeds-section'

const feed: ProjectFeedRow = {
    id: 'feed-1',
    url: 'https://example.com/feed.xml',
    title: 'Studio notes',
    enabled: true,
    lastPolledAt: 1_800_000_000_000,
    nextPollAt: 1_800_003_600_000,
    consecutiveFailures: 0,
    lastError: null,
    createdAt: 1_800_000_000_000,
    updatedAt: 1_800_000_000_000,
}

const noop = async () => {}
const viewProps = {
    locale: 'en',
    timeZone: 'Europe/Paris',
    onRefusal: () => {},
    onToggleProject: noop,
    onAddFeed: noop,
    onUpdateFeed: noop,
    onRemoveFeed: noop,
}

function renderView(data: ProjectFeedsData) {
    return renderToStaticMarkup(<ProjectFeedsView data={data} {...viewProps} />)
}

describe('ProjectFeedsView permissions', () => {
    test('a viewer sees the feeds and the paused installation notice, with nothing to edit', () => {
        const html = renderView({
            feeds: [feed],
            enabled: true,
            installationEnabled: false,
            canManage: false,
        })

        expect(html).toContain('Studio notes')
        expect(html).toContain('example.com/feed.xml')
        expect(html).toContain('Next check:')
        expect(html).toContain('Feed checks are off for the whole installation')
        expect(html).toContain('role="switch"')
        // Read-only means no text fields and no actions: the switch is the
        // only control, shown disabled in the state it is in.
        expect(html).not.toContain('type="text"')
        expect(html).not.toContain('id="project-feed-url"')
        expect(html).not.toContain('>Add feed<')
        expect(html).not.toContain('>Pause<')
        expect(html).not.toContain('>Remove feed<')
    })

    test('an editor sees the add form and feed actions, and no installation notice while it is on', () => {
        const html = renderView({
            feeds: [feed],
            enabled: true,
            installationEnabled: true,
            canManage: true,
        })

        expect(html).toContain('>Add feed<')
        expect(html).toContain('Feed address')
        expect(html).toContain('>Pause<')
        expect(html).toContain('>Edit<')
        expect(html).toContain('>Remove feed<')
        expect(html).not.toContain('Feed checks are off for the whole installation')
    })

    test('a paused feed reads as paused and offers resume instead of a next check', () => {
        const html = renderView({
            feeds: [{ ...feed, enabled: false }],
            enabled: true,
            installationEnabled: true,
            canManage: true,
        })

        expect(html).toContain('Paused')
        expect(html).toContain('>Resume<')
        expect(html).not.toContain('Next check:')
    })

    test('a feed that has never been checked says so', () => {
        const html = renderView({
            feeds: [{ ...feed, nextPollAt: null }],
            enabled: true,
            installationEnabled: true,
            canManage: false,
        })

        expect(html).toContain('Not checked yet')
    })
})

describe('feedErrorMessage', () => {
    test('turns stored poll failures into plain sentences', () => {
        expect(feedErrorMessage('response_too_large')).toContain('too large')
        expect(feedErrorMessage('too_large')).toContain('too large')
        expect(feedErrorMessage('malformed')).toContain('not readable as a feed')
        expect(feedErrorMessage('not_a_feed')).toContain('not an RSS or Atom feed')
        expect(feedErrorMessage('invalid_url: the stored feed address is not a URL')).toContain(
            'not a public https address'
        )
        expect(feedErrorMessage('the feed answered 404')).toContain('404')
        expect(feedErrorMessage('redirect_not_followed: the feed answered 301')).toContain(
            'redirect'
        )
        expect(feedErrorMessage('fetch failed')).toBe('fetch failed')
    })

    test('the row shows the last failure in plain words', () => {
        const html = renderView({
            feeds: [{ ...feed, lastError: 'the feed answered 404', consecutiveFailures: 2 }],
            enabled: true,
            installationEnabled: true,
            canManage: false,
        })

        expect(html).toContain('Last check did not work:')
        expect(html).toContain('404')
    })
})

describe('pending actions', () => {
    test('a pausing feed keeps the Pause label and reports busy', () => {
        const html = renderToStaticMarkup(
            <ProjectFeedRowItem
                busyKey={`pause:${feed.id}`}
                canManage={true}
                editName=""
                editing={false}
                error={null}
                feed={feed}
                locale="en"
                timeZone="Europe/Paris"
                onCancelEdit={() => {}}
                onEditNameChange={() => {}}
                onRemoveRequest={() => {}}
                onSaveRename={noop}
                onStartEdit={() => {}}
                onToggleFeed={() => {}}
            />
        )

        expect(html).toContain('aria-busy="true"')
        expect(html).toContain('>Pause<')
    })

    test('the remove dialog keeps its label while pending and says drafts stay', () => {
        const html = renderToStaticMarkup(
            <Dialog open={true}>
                <RemoveFeedDialogContent
                    error={null}
                    feedName={feedDisplayName(feed)}
                    pending={true}
                    onCancel={() => {}}
                    onConfirm={() => {}}
                />
            </Dialog>
        )

        expect(html).toContain('Remove this feed?')
        expect(html).toContain('Drafts already made from this feed stay in this project')
        expect(html).toContain('aria-busy="true"')
        expect(html).toContain('>Remove feed<')
    })
})
