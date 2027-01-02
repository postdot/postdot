import { expect, it } from 'bun:test'

import { prepareSourceDocument } from './source-document'

it('strips PDF page markers from the full source body', () => {
    const raw = '<!-- page 1 -->\nWorkshop opens at 10.\n<!-- page 2 -->\nBrake cable: 4 EUR.'
    expect(prepareSourceDocument(raw)).toEqual({
        body: 'Workshop opens at 10.\nBrake cable: 4 EUR.',
        slice: null,
    })
})

it('maps raw cited passage offsets cleanly across preceding page markers', () => {
    const raw = '<!-- page 1 -->\nIntro.\n<!-- page 2 -->\nBrake cable costs 4 EUR.\nEnd.'
    const target = 'Brake cable costs 4 EUR.'
    const offset = raw.indexOf(target)
    expect(prepareSourceDocument(raw, offset, target.length).slice).toEqual({
        before: 'Intro.\n',
        passage: target,
        after: '\nEnd.',
    })
})

it('snaps cleanly without corrupting text when an offset lands inside a page marker', () => {
    const raw = '<!-- page 1 -->\nAlpha.\n<!-- page 2 -->\nBravo.'
    const insideMarker = raw.indexOf('page 2')
    const prepared = prepareSourceDocument(raw, insideMarker, 'page 2 -->\nBravo.'.length)
    expect(prepared.body).not.toContain('<!--')
    expect(prepared.slice).toEqual({
        before: 'Alpha.\n',
        passage: 'Bravo.',
        after: '',
    })
})
