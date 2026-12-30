import { describe, expect, test } from 'bun:test'

import type { AssistantApprovalSnapshot, AssistantApprovalTarget } from '@postdot/core'
import { renderToStaticMarkup } from 'react-dom/server'

import { loadApprovalDetails } from '@/lib/assistant-approval'

import { ApprovalCard } from './assistant-approval-card'

const rightToLeftOverride = String.fromCodePoint(0x202e)
const project = { id: 'p1', name: 'Editorial', timeZone: 'UTC' }

function target(id: string, overrides: Partial<AssistantApprovalTarget> = {}) {
    return {
        id,
        title: `Post ${id}`,
        channelName: `Channel ${id}`,
        state: 'scheduled',
        scheduledAt: Date.UTC(2026, 11, 1, 9),
        draftRevision: null,
        updatedAt: 1,
        ...overrides,
    } satisfies AssistantApprovalTarget
}

function render(
    name: string,
    snapshot: AssistantApprovalSnapshot | undefined,
    args: Record<string, unknown> = {}
) {
    return renderToStaticMarkup(
        <ApprovalCard
            approval={{ callId: 'c1', name, arguments: args, snapshot }}
            label={name}
            onDecide={() => {}}
            renderOpen={href => <a href={href}>open</a>}
        />
    )
}

describe('loadApprovalDetails', () => {
    test('refuses approval without a server snapshot', () => {
        expect(loadApprovalDetails({ name: 'cancel_publications', arguments: {} })).toBeNull()
        const html = render('cancel_publications', undefined, { project: 'Editorial' })
        expect(html).toContain('disabled=""')
        expect(html).not.toContain('Editorial')
    })

    test('keeps every target and previews the first three', () => {
        const targets = ['a', 'b', 'c', 'd', 'e'].map(id => target(id))
        const details = loadApprovalDetails({
            name: 'cancel_publications',
            arguments: {},
            snapshot: { project, targets },
        })
        expect(details?.preview.map(item => item.id)).toEqual(['a', 'b', 'c'])
        expect(details?.targets).toHaveLength(5)
        expect(details?.hidden).toBe(2)
        expect(details?.canApprove).toBe(true)
        expect(details?.path).toBe('queue')
    })

    test('rejects snapshots carrying unsafe record ids', () => {
        expect(
            loadApprovalDetails({
                name: 'delete_draft',
                arguments: {},
                snapshot: { project, targets: [target('../api')] },
            })
        ).toBeNull()
        expect(
            loadApprovalDetails({
                name: 'delete_draft',
                arguments: {},
                snapshot: { project: { ...project, id: 'p/1' }, targets: [target('a')] },
            })
        ).toBeNull()
    })

    test('requires a pinned time to schedule', () => {
        const base = { name: 'schedule_publications', arguments: {} }
        expect(
            loadApprovalDetails({ ...base, snapshot: { project, targets: [target('a')] } })
                ?.canApprove
        ).toBe(false)
        expect(
            loadApprovalDetails({
                ...base,
                snapshot: { project, targets: [target('a')], scheduledAt: 2 },
            })?.canApprove
        ).toBe(true)
    })

    test('mirrors the mark_published URL rules', () => {
        const snapshot = { project, targets: [target('a')], url: 'https://example.com/p' }
        const approve = (url: unknown, pinned: AssistantApprovalSnapshot = snapshot) =>
            loadApprovalDetails({ name: 'mark_published', arguments: { url }, snapshot: pinned })
                ?.canApprove
        expect(approve('https://example.com/p')).toBe(true)
        expect(approve(' https://example.com/p ')).toBe(true)
        expect(approve('https://example.com/other')).toBe(false)
        expect(approve('https://example.com/p\u0000')).toBe(false)
        expect(approve('javascript:alert(1)')).toBe(false)
        expect(approve('//example.com/p')).toBe(false)
        expect(approve('https://user@example.com/p')).toBe(false)
        expect(approve(undefined, { project, targets: [target('a')] })).toBe(true)
        expect(approve('', { project, targets: [target('a')] })).toBe(true)
    })

    test('requires media and a post to attach media', () => {
        const post = { id: 'post1', title: 'Launch', sourceRevision: 3 }
        const attach = (snapshot: AssistantApprovalSnapshot) =>
            loadApprovalDetails({ name: 'attach_media', arguments: {}, snapshot })
        expect(attach({ project, targets: [], post })?.canApprove).toBe(false)
        const details = attach({ project, targets: [], post, media: [{ id: 'm1', name: 'a.png' }] })
        expect(details?.canApprove).toBe(true)
        expect(details?.path).toBe('posts/post1')
    })
})

describe('ApprovalCard', () => {
    test('shows the whole new text of an edited draft, with the channels it changes', () => {
        const post = { id: 'post1', title: 'Launch', sourceRevision: 3 }
        const text = `First line.\n\n${'Long. '.repeat(100)}The end.`
        const edited = { project, targets: [target('a')], post, summaryLines: [text] }
        const html = render('edit_draft', edited)
        expect(html).toContain('First line.')
        expect(html).toContain('The end.')
        expect(html).toContain('Channel a')
        expect(html).not.toContain('disabled=""')
        // Without the text there is nothing to agree to.
        expect(
            loadApprovalDetails({
                name: 'edit_draft',
                arguments: {},
                snapshot: { project, targets: [target('a')], post },
            })?.canApprove
        ).toBe(false)
    })

    test('renders the pinned project, not the name the model sent', () => {
        const html = render(
            'cancel_publications',
            { project, targets: [target('a')] },
            { project: 'Somebody else' }
        )
        expect(html).toContain('<bdi>Editorial</bdi>')
        expect(html).not.toContain('Somebody else')
        expect(html).toContain('href="/dashboard/projects/p1/publications/a"')
        expect(html).not.toContain('disabled=""')
    })

    test('lists every target in a disclosure beyond the preview', () => {
        const targets = ['a', 'b', 'c', 'd'].map(id => target(id))
        const html = render('cancel_publications', { project, targets })
        expect(html).toContain('data-approval-all-targets')
        expect(html).toContain('Channel d')
        expect(html.match(/Channel a/g)).toHaveLength(2)
    })

    test('flags writes to another project and shows the draft', () => {
        const html = render('create_draft', {
            project,
            crossProject: true,
            targets: [],
            channels: [{ id: 'ch1', name: 'Blog', profileId: 'devto' }],
            draftTitle: 'Leak <b>',
            draftExcerpt: 'Body',
        })
        expect(html).toContain('data-approval-cross-project')
        expect(html).toContain('Leak &lt;b&gt;')
        expect(html).toContain('<bdi>Blog</bdi>')
    })

    test('isolates the post title for attach_media', () => {
        const html = render('attach_media', {
            project,
            targets: [target('a')],
            post: { id: 'post1', title: `${rightToLeftOverride}evil`, sourceRevision: 1 },
            media: [{ id: 'm1', name: 'photo.png' }],
        })
        expect(html).toContain(`<bdi>${rightToLeftOverride}evil</bdi>`)
        expect(html).toContain('<bdi>photo.png</bdi>')
    })

    test('renders post-level cancel, duplicate, delete and restore cards with published notice', () => {
        const post = { id: 'post1', title: 'Autumn release', sourceRevision: 2 }
        const published = target('pub-live', {
            channelName: 'Bluesky',
            state: 'published',
            scheduledAt: null,
            publishedAt: Date.UTC(2026, 10, 19, 14),
            externalUrl: 'https://bsky.app/profile/postdot/post/123',
        })
        const scheduled = target('pub-sched', {
            channelName: 'Newsletter',
            state: 'scheduled',
            scheduledAt: Date.UTC(2026, 11, 1, 9),
        })

        expect(
            loadApprovalDetails({
                name: 'cancel_post',
                arguments: {},
                snapshot: { project, post, targets: [published] },
            })?.canApprove
        ).toBe(false)
        expect(
            loadApprovalDetails({
                name: 'cancel_post',
                arguments: {},
                snapshot: { project, post, targets: [scheduled, published] },
            })?.canApprove
        ).toBe(true)

        expect(
            loadApprovalDetails({
                name: 'duplicate_post',
                arguments: {},
                snapshot: { project, post, targets: [published], channels: [] },
            })?.canApprove
        ).toBe(false)
        expect(
            loadApprovalDetails({
                name: 'duplicate_post',
                arguments: {},
                snapshot: {
                    project,
                    post,
                    targets: [published],
                    channels: [{ id: 'ch1', name: 'Bluesky', profileId: 'bluesky' }],
                },
            })?.canApprove
        ).toBe(true)

        const deletePublishedHtml = render('delete_post', {
            project,
            post,
            targets: [scheduled, published],
        })
        expect(deletePublishedHtml).toContain('<bdi>Autumn release</bdi>')
        expect(deletePublishedHtml).toContain('data-approval-published-stays')
        expect(deletePublishedHtml).toContain('https://bsky.app/profile/postdot/post/123')
        expect(deletePublishedHtml).toContain('(bsky.app)')
        expect(deletePublishedHtml).toContain('href="/dashboard/projects/p1/posts/post1"')

        const deleteDraftHtml = render('delete_post', {
            project,
            post,
            targets: [scheduled],
        })
        expect(deleteDraftHtml).not.toContain('data-approval-published-stays')

        const restoreHtml = render('restore_post', {
            project,
            post: { id: 'post1', title: 'Autumn release', deletedAt: 500 },
            targets: [published],
        })
        expect(restoreHtml).toContain('<bdi>Autumn release</bdi>')
        expect(restoreHtml).not.toContain('data-approval-published-stays')
        expect(restoreHtml).not.toContain('disabled=""')

        const duplicateHtml = render('duplicate_post', {
            project,
            post,
            targets: [scheduled, published],
            channels: [
                { id: 'ch1', name: 'Newsletter', profileId: 'devto' },
                { id: 'ch2', name: 'Bluesky', profileId: 'bluesky' },
            ],
        })
        expect(duplicateHtml).toContain('border border-border bg-surface-raised')
        expect(duplicateHtml).toContain('<bdi>Newsletter</bdi>')
        expect(duplicateHtml).toContain('<bdi>Bluesky</bdi>')

        const manyTargets = Array.from({ length: 5 }, (_, index) => ({
            ...scheduled,
            id: `pub-${index + 1}`,
            channelId: `ch-${index + 1}`,
            channelName: `Channel ${index + 1}`,
        }))
        const manyHtml = render('delete_post', {
            project,
            post,
            targets: manyTargets,
        })
        expect(manyHtml).toContain('data-approval-all-targets')
        expect(manyHtml).toContain('<bdi>Channel 5</bdi>')
    })

    test('renders browser_submit approval card with session, summary, and page URL', () => {
        const html = render('browser_submit', {
            project,
            targets: [target('pub-1', { channelName: 'My Blog' })],
            url: 'https://blog.example.com/editor',
            browserSubmit: {
                profile: 'my-blog',
                url: 'https://blog.example.com/editor',
                origin: 'https://blog.example.com',
                summary: 'Click Publish on blog.example.com',
                selector: 'button[type=submit]',
            },
        })
        expect(html).toContain('<bdi>Click Publish on blog.example.com</bdi>')
        expect(html).toContain('<bdi>my-blog</bdi>')
        expect(html).toContain('https://blog.example.com/editor')
        expect(html).not.toContain('disabled=""')
    })
})

describe('scheduled time zone label', () => {
    // The viewer zone is injected by stubbing the default Intl formatter, the one
    // getBrowserTimeZone() reads, so both directions run on every machine timezone.
    function renderWithViewerTimeZone(viewerTimeZone: string) {
        const RealDateTimeFormat = Intl.DateTimeFormat
        // A callable stand-in, not a class: React DOM also calls Intl.DateTimeFormat
        // as a plain function, which a class constructor would reject.
        const InjectedDateTimeFormat = function (
            this: unknown,
            locales?: string | string[],
            options?: Intl.DateTimeFormatOptions
        ) {
            const instance = new RealDateTimeFormat(locales, options)
            if (options?.timeZone === undefined) {
                const resolvedOptions = instance.resolvedOptions.bind(instance)
                instance.resolvedOptions = () => ({
                    ...resolvedOptions(),
                    timeZone: viewerTimeZone,
                })
            }
            return instance
        }
        Intl.DateTimeFormat = InjectedDateTimeFormat as typeof Intl.DateTimeFormat
        try {
            return render('cancel_publications', { project, targets: [target('a')] })
        } finally {
            Intl.DateTimeFormat = RealDateTimeFormat
        }
    }

    test('labels the project zone when the viewer reads another zone', () => {
        expect(renderWithViewerTimeZone('Europe/Berlin')).toContain('UTC time')
    })

    test('omits the project zone when the viewer shares it', () => {
        expect(renderWithViewerTimeZone('UTC')).not.toContain('UTC time')
    })
})

describe('pictures and videos', () => {
    const generation = { prompt: 'A glass koi pond', model: 'studio-large' }

    test('the card shows the prompt, the model and the cost, and can be approved', () => {
        const picture = render('generate_image', { project, targets: [], generation })
        expect(picture).toContain('A glass koi pond')
        expect(picture).toContain('studio-large')
        expect(picture).not.toContain('disabled=""')
        const video = render('generate_video', {
            project,
            targets: [],
            generation: {
                ...generation,
                video: { seconds: 5, aspectRatio: '16:9' },
                estimatedCost: 0.3475,
            },
        })
        expect(video).toContain('$0.35')
        expect(video).toContain('16:9')
        expect(video).not.toContain('disabled=""')
    })

    test('without its prompt there is nothing to approve', () => {
        expect(render('generate_image', { project, targets: [] })).toContain('disabled=""')
    })
})

describe('the answer for good', () => {
    const snapshot = { project, targets: [target('a')], scheduledAt: Date.UTC(2026, 11, 2) }

    test('is offered with what it allows and where, only when the server offers it', () => {
        const offered = render('schedule_publications', { ...snapshot, remember: 'plan' })
        expect(offered).toContain('data-approve-always')
        expect(offered.split('data-approve-always')[1]).toContain('Editorial')
        expect(render('schedule_publications', snapshot)).not.toContain('data-approve-always')
    })

    test('never appears on an action nobody can approve', () => {
        const broken = render('schedule_publications', {
            ...snapshot,
            targets: [],
            remember: 'plan',
        })
        expect(broken).not.toContain('data-approve-always')
    })
})
