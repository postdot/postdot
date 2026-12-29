import { expect, test } from 'bun:test'

import { captureText, pageCapture, webAddress } from './capture'
import { pictureFromPage, readPictureInPage } from './pictures'

const page = (raw: unknown) => pageCapture(raw)
const bread = { title: 'Bread at home', address: 'https://blog.example/bread' }

test('nothing a page declares is trusted to have the right shape', () => {
    for (const raw of [undefined, null, 'text', 7, [], { title: {}, address: 3 }])
        expect(page(raw)).toEqual({ title: '', address: '', selection: '' })
    expect(page({ ...bread, address: 'file:///etc/passwd' }).address).toBe('')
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

test('a selection says more than the title, and always comes with its address', () => {
    expect(captureText(page(bread))).toBe('Bread at home\n\nhttps://blog.example/bread')
    const selected = pageCapture(bread, 'Flour, water')
    expect(captureText(selected)).toBe('Flour, water\n\nhttps://blog.example/bread')
})

test('only the bytes of a picture come back from a page', () => {
    expect(pictureFromPage('data:image/png;base64,AAAA')).toBeNull()
    for (const value of [null, {}, 'data:text/html;base64,AAAA', 'https://blog.example/a.png'])
        expect(pictureFromPage(value)).toBeNull()
})

test('a picture served as binary data keeps the original bytes and gets its actual type', async () => {
    const png =
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
    expect(pictureFromPage(`data:image/png;base64,${png}`)?.type).toBe('image/png')
    const picture = pictureFromPage(`data:application/octet-stream;base64,${png}`)
    expect(picture?.type).toBe('image/png')
    expect(await picture?.bytes()).toEqual(new Uint8Array(Buffer.from(png, 'base64')))
    expect(pictureFromPage('data:application/octet-stream;base64,AAAA')).toBeNull()
})

test('the page distinguishes an oversized picture from a blocked read', async () => {
    expect(await readPictureInPage('data:image/png;base64,AAAA', 2)).toBe('size')
    expect(await readPictureInPage('data:text/html,login', 100)).toBe('type')
    expect(await readPictureInPage('invalid address', 100)).toBeNull()
})
