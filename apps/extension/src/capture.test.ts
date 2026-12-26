import { expect, test } from 'bun:test'

import { pageCapture, webAddress } from './capture'
import { emptyDraft, withCapture } from './draft'
import { pictureFromPage } from './pictures'

const from = { id: 'capture', tabId: 1 }
const page = (raw: unknown, id = 'capture') => pageCapture(raw, { ...from, id })
const bread = { title: 'Bread at home', address: 'https://blog.example/bread' }

test('nothing a page declares is trusted to have the right shape', () => {
    for (const raw of [undefined, null, 'text', 7, [], { title: {}, address: 3, picture: [] }])
        expect(page(raw)).toMatchObject({ title: '', address: '', selection: '', picture: '' })
    expect(
        page({ ...bread, picture: 'javascript:alert(1)', address: 'file:///etc/passwd' })
    ).toMatchObject({ address: '', picture: '' })
    expect(webAddress('data:text/html,<p>')).toBe('')
})

test('text of a page is cut to a length and loses its control characters', () => {
    const capture = page({ title: `Bread\u0000\u001b[31m\nat home${'!'.repeat(600)}` })
    expect(capture.title.startsWith('Bread[31m at home!')).toBe(true)
    expect(capture.title).toHaveLength(500)
    const prefix = 'a'.repeat(499)
    expect(page({ title: prefix + '🍞' }).title).toBe(prefix)
})

test('the address shared is the clean one of the page being read', () => {
    const address = (current: string, canonical = '') =>
        page({ address: current, canonical }).address
    expect(address('https://blog.example/bread?utm_source=x&page=2&fbclid=1')).toBe(
        'https://blog.example/bread?page=2'
    )
    expect(address('https://blog.example/b?ref=7', 'https://blog.example/bread')).toBe(
        'https://blog.example/bread'
    )
    // Another site, or a home page declared everywhere, would replace what the person reads.
    expect(address(bread.address, 'https://other.example/bread')).toBe(bread.address)
    expect(address(bread.address, 'https://blog.example/')).toBe(bread.address)
})

test('another page replaces an untouched one, and never what the person wrote', () => {
    const first = withCapture(emptyDraft('one'), page(bread))
    expect(first.text).toBe('Bread at home\n\nhttps://blog.example/bread')
    const rye = page({ title: 'Rye', address: 'https://blog.example/rye' }, 'second')
    expect(withCapture(first, rye).text).toBe('Rye\n\nhttps://blog.example/rye')
    const written = withCapture({ ...first, text: 'To read.' }, rye)
    expect(written.text).toBe('To read.\n\nRye\n\nhttps://blog.example/rye')
    expect(withCapture(written, { ...rye, id: 'again' }).text).toBe(written.text)
})

test('only the bytes of a picture come back from a page', () => {
    expect(pictureFromPage('data:image/png;base64,AAAA')?.type).toBe('image/png')
    for (const value of [null, {}, 'data:text/html;base64,AAAA', 'https://blog.example/a.png'])
        expect(pictureFromPage(value)).toBeNull()
})
