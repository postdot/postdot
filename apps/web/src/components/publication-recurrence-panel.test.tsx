import { describe, expect, test } from 'bun:test'

import { renderToStaticMarkup } from 'react-dom/server'

import { RecurrenceIntervalField, RecurrenceZoneNote } from './publication-recurrence-panel'

describe('RecurrenceZoneNote', () => {
    test('names the project time zone at the point of choice', () => {
        const html = renderToStaticMarkup(
            <RecurrenceZoneNote timeZone="Europe/Paris" locale="en" />
        )

        expect(html).toContain('Time zone: Europe/Paris')
        expect(html).toContain('data-recurrence-time-zone="true"')
    })

    test('shows the zone the panel was given, not the browser zone', () => {
        const html = renderToStaticMarkup(
            <RecurrenceZoneNote timeZone="America/New_York" locale="en" />
        )

        expect(html).toContain('America/New_York')
        expect(html).not.toContain('Europe/Paris')
    })
})

describe('RecurrenceIntervalField', () => {
    test('edits the interval through one numeric input and no second control', () => {
        const html = renderToStaticMarkup(
            <RecurrenceIntervalField value="30" onChange={() => {}} />
        )

        expect(html.match(/<input/g)).toHaveLength(1)
        expect(html).not.toContain('data-slot="select-trigger"')
        expect(html).toContain('value="30"')
    })

    test('states the valid range next to the input', () => {
        const html = renderToStaticMarkup(<RecurrenceIntervalField value="" onChange={() => {}} />)

        expect(html).toContain('7')
        expect(html).toContain('365')
    })
})
