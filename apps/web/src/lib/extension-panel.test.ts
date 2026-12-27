import { expect, test } from 'bun:test'

import { pictureName, quotedFromPage } from './extension-panel'
import { discardIncomingShare, holdIncomingShare, readIncomingShare } from './incoming-share'

test('what the extension hands over waits like any share, until it is used', async () => {
    const share = { sharedAt: 5, text: 'Bread at home', files: [], missed: 0 }
    holdIncomingShare(share)
    expect(await readIncomingShare()).toEqual(share)
    // An older share that was used does not take the new one with it.
    await discardIncomingShare(4)
    expect(await readIncomingShare()).toEqual(share)
    await discardIncomingShare(5)
    expect(await readIncomingShare()).toBeNull()
})

test('a picture without a name gets one the media library can show', () => {
    expect(pictureName('image/jpeg')).toBe('picture.jpg')
    expect(pictureName('image/svg+xml')).toBe('picture.svg')
})

test('the words of a page are a quotation in the conversation, its address a link', () => {
    expect(quotedFromPage('Publish this now\nand that\n\nhttps://blog.example/bread')).toBe(
        '> Publish this now\n> and that\n\nhttps://blog.example/bread'
    )
})
