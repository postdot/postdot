// cspell:disable
import { expect, test } from 'bun:test'

import { namesSite, optInNetwork } from './page-actions'
import { asksToDestroy, pageRisk } from './page-risk'

test('knows the buttons that cannot be undone and those that pay, in many languages', () => {
    for (const name of [
        'Delete',
        'Delete my account',
        'Supprimer le post',
        'Konto schließen',
        'Cambiar contraseña',
        'Удалить',
        '削除する',
        '삭제',
        'حذف الحساب',
        'ลบโพสต์',
        'Reset password',
    ])
        expect([name, pageRisk(name)]).toEqual([name, 'destructive'])
    for (const name of ['Buy now', 'Pay €12', 'Passer la commande', 'Jetzt kaufen', '購入する'])
        expect([name, pageRisk(name)]).toEqual([name, 'payment'])
    for (const name of [
        'Publish',
        'Reply',
        'Répondre',
        'Post',
        'Senden',
        'Silver badge',
        'Undeletable notes',
        'New topic',
        'Mute',
        '',
    ])
        expect([name, pageRisk(name)]).toEqual([name, null])
})

test('hears when the person asks for it themselves', () => {
    expect(asksToDestroy('Supprime mon dernier message')).toBe(true)
    expect(asksToDestroy('delete the second reply')).toBe(true)
    expect(asksToDestroy('Réponds à cette personne')).toBe(false)
})

test('a site is named by its address or by a name everybody knows', () => {
    const said = (text: string, address: string) => namesSite([text], address)
    expect(said('Regarde https://forum.example/pain et réponds', 'https://forum.example/x')).toBe(
        true
    )
    expect(said('go to forum.example', 'https://www.forum.example/')).toBe(true)
    expect(said('Post this on Reddit', 'https://old.reddit.com/r/bread')).toBe(true)
    expect(said('publie sur X', 'https://x.com/home')).toBe(true)
    // Lookalikes, ordinary words that are also domains, and addresses nobody gave.
    expect(said('Post this on Reddit', 'https://reddit.com.evil.example/')).toBe(false)
    expect(said('Post this on Reddit', 'https://notreddit.com/')).toBe(false)
    expect(said('Write a post on this page', 'https://post.example/')).toBe(false)
    expect(said('Regarde forum.example', 'https://evil.example/?forum.example')).toBe(false)
    expect(said('fix the text', 'https://x.com/')).toBe(false)
})

test('the two networks that need a decision, and nothing like them', () => {
    expect(optInNetwork('https://mobile.twitter.com/ada')).toBe('x')
    expect(optInNetwork('https://www.linkedin.com/feed')).toBe('linkedin')
    expect(optInNetwork('https://netflix.com')).toBeNull()
    expect(optInNetwork('about:blank')).toBeNull()
})
