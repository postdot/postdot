import { expect, test } from 'bun:test'

import { dispatchExampleDestinations } from './dispatch-example'

// P7: the illustration's marks sit on white tiles in both themes; X drew itself in the page's
// ink, so in the dark theme the tile read as an empty square.
test('every mark in the sign-in illustration brings its own ink', () => {
    for (const destination of dispatchExampleDestinations) {
        expect({ name: destination.name, fill: destination.mark.fill }).not.toEqual({
            name: destination.name,
            fill: 'currentColor',
        })
    }
})
