import { describe, expect, test } from 'bun:test'

import { renderToStaticMarkup } from 'react-dom/server'

import { Skeleton, SkeletonRegion, SkeletonText } from './skeleton'

describe('skeleton placeholders', () => {
    test('a bar is decorative and stops animating when motion is reduced', () => {
        const html = renderToStaticMarkup(<Skeleton className="h-4 w-10" />)

        expect(html).toContain('aria-hidden="true"')
        expect(html).toContain('animate-pulse')
        expect(html).toContain('motion-reduce:animate-none')
    })

    test('a paragraph of bars ends on a short line', () => {
        const html = renderToStaticMarkup(<SkeletonText lines={2} />)

        expect(html.match(/data-slot="skeleton"/g)?.length).toBe(2)
        expect(html).toContain('w-1/2')
    })

    test('a region announces the read once and marks itself busy', () => {
        const html = renderToStaticMarkup(
            <SkeletonRegion label="Loading publications">
                <Skeleton />
                <Skeleton />
            </SkeletonRegion>
        )

        expect(html.match(/role="status"/g)?.length).toBe(1)
        expect(html).toContain('aria-busy="true"')
        expect(html).toContain('sr-only')
        // Every bar inside the region is decorative, so the region carries the only name.
        expect(html.match(/aria-hidden="true"/g)?.length).toBe(2)
    })

    test('the live region sits outside the busy container', () => {
        const html = renderToStaticMarkup(
            <SkeletonRegion label="Loading publications">
                <Skeleton />
            </SkeletonRegion>
        )

        // A live region inside a busy subtree would not be spoken until the read ends.
        const live = html.indexOf('role="status"')
        expect(live).toBeGreaterThan(-1)
        expect(live).toBeLessThan(html.indexOf('aria-busy="true"'))
    })
})
