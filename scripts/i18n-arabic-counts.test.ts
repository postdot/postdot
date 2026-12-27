import { expect, test } from 'bun:test'

import catalog from '../apps/web/messages/ar.json'

/**
 * Arabic reads "few" (3 to 10, 103 to 110) with a plural noun and "other" (100 to 102, 200…)
 * with a singular one, as "many" (11 to 99) does. Copying "few" into "other" says "100 posts"
 * the way a foreigner would.
 */
test('Arabic counts from 100 to 102 do not take the plural of 3 to 10', () => {
    const wrong = Object.entries(catalog).flatMap(([key, message]) => {
        if (typeof message === 'string') return []
        const forms = new Map(
            Object.entries(message[0]!.match).map(([when, text]) => [when.split('=').at(-1), text])
        )
        // A message without a number, or whose words never change, has nothing to agree.
        const counted = /\{\w+\}/.test(forms.get('other') ?? '')
        const agrees = forms.get('many') !== forms.get('few')
        return counted && agrees && forms.get('other') === forms.get('few') ? [key] : []
    })
    expect(wrong).toEqual([])
})
