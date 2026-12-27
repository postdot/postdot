import { expect, test } from 'bun:test'

import { circlesAsPaths } from './svg-shapes'

test('circles and ellipses become paths that keep their paint', () => {
    expect(circlesAsPaths('<circle cx="5" cy="6" fill="url(#g)" r="2"/>')).toBe(
        '<path d="M7 6A2 2 0 1 1 3 6A2 2 0 1 1 7 6Z" fill="url(#g)"/>'
    )
    expect(circlesAsPaths('<ellipse rx="3" ry="1"><title>Sun</title></ellipse><rect/>')).toBe(
        '<path d="M3 0A3 1 0 1 1 -3 0A3 1 0 1 1 3 0Z"><title>Sun</title></path><rect/>'
    )
})

test('a shape next to another keeps its own content', () => {
    const two = circlesAsPaths('<circle r="1"/><circle r="2"></circle>')
    expect(two.match(/<path /gu)).toHaveLength(2)
    expect(two).not.toContain('circle')
})

test('a size that depends on the page is left alone', () => {
    const relative = '<circle cx="50%" cy="1" r="2"/><circle cx="1" r="0"/><ellipse rx="4"/>'
    expect(circlesAsPaths(relative)).toBe(relative)
})
