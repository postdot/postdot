/* cspell:disable */
import { describe, expect, test } from 'bun:test'

import { asksAgain, asksForReminder, claimsDone } from './claims'
import { spokenTimes } from './spoken'
import { dotNoticeLocales, screens } from './words'

describe('an answer that says too much', () => {
    test.each([
        'Décalé à samedi matin, au moment où les gens passent à l’atelier.',
        'Remis à samedi matin.',
        'Retour à samedi 9 h, comme la première fois.',
        'C’est planifié pour samedi.',
        'Moved to Saturday morning.',
        'Done, it’s scheduled for Saturday.',
        'Programado para el sábado.',
        'Der Beitrag ist jetzt für Samstag geplant.',
        'Spostato a sabato.',
        'Agendado para sábado.',
        'De post is nu voor zaterdag ingepland.',
        'Zaplanowane na sobotę.',
        'Перенесено на субботу.',
        'Cumartesi gününe taşındı.',
        '土曜日に変更しました。',
        '已改到周六。',
    ])('says it is done: %s', text => expect(claimsDone(text)).toBe(true))

    test.each([
        'Samedi matin alors, il reste à accepter la carte.',
        'Planifié dès que vous acceptez la carte.',
        'J’ai préparé les deux annonces.',
        'Il n’est pas encore planifié.',
        'I would move it to Saturday: people walk by the shop then.',
        'It’s scheduled once you accept.',
        'Der Beitrag wird für Samstag geplant, sobald Sie zustimmen.',
        'Vos posts qui marchent le mieux sont des vélos qui repartent.',
    ])('leaves alone: %s', text => expect(claimsDone(text)).toBe(false))
})

describe('a reminder somebody asks for', () => {
    test.each([
        'rappelle moi dans 10 minutes de valider les deux annonces de fermeture',
        'y a un minimum de combien ? mets m’en un rappel au plus tôt alors',
        'Remind me tomorrow to call Lea',
        'Recuérdame mañana llamar a Lea',
        'Erinnern Sie mich morgen daran',
        'Ricordami di chiamare Lea',
        'Me lembra amanhã de ligar',
        'Herinner me er morgen aan',
        'Przypomnij mi jutro',
        'Напомни мне завтра',
        'Yarın bana hatırlat',
        'Ingatkan saya besok',
        '明天提醒我',
        '明日リマインドして',
        'ذكرني غدا',
    ])('%s', text => expect(asksForReminder(text)).toBe(true))
    test('a plain message is none', () => {
        expect(asksForReminder('le local est fermé la semaine prochaine')).toBe(false)
        expect(asksForReminder('This picture reminds me of summer')).toBe(false)
    })
})

describe('times as people say them', () => {
    const now = Date.UTC(2026, 11, 30, 14, 11)
    const spoken = (text: string, locale = 'fr') => spokenTimes(text, locale, 'Europe/Paris', now)
    test('today, only the hour', () => {
        expect(spoken('Je te rappelle à 2026-12-30 15:21.')).toBe(
            'Je te rappelle à 15\u00A0h\u00A021.'
        )
        expect(spoken('Ich melde mich um 2026-12-30 15:21.', 'de')).toBe('Ich melde mich um 15:21.')
    })
    test('another day, its name', () => {
        expect(spoken('Prévu le 2027-01-02 09:00.')).toBe('Prévu le samedi 2 janvier, 9\u00A0h.')
        expect(spoken('Closed until 2027-01-09.', 'en')).toBe('Closed until Saturday, January 9.')
    })
    test('an address and what is no date stay as they are', () => {
        for (const text of [
            'https://example.com/2026-12-30/post',
            'IMG_2026-12-30.jpg',
            'Dossier 2026-13-45',
        ])
            expect(spoken(text)).toBe(text)
    })
})
/* cspell:enable */

test('the bot calls the screens of Studio by the names Studio gives them', async () => {
    const keys = [
        'nav_settings',
        'installation_general_title',
        'installation_assistant_title',
        'labs_settings_title',
        'web_search_settings_title',
        'feeds_title',
    ]
    for (const [locale, names] of Object.entries(screens)) {
        const catalog = (await Bun.file(
            new URL(`../../../../web/messages/${locale}.json`, import.meta.url)
        ).json()) as Record<string, string>
        expect(names).toEqual(keys.map(key => catalog[key]!))
    }
    expect(Object.keys(screens).toSorted()).toEqual(
        dotNoticeLocales.filter(locale => locale !== 'en').toSorted()
    )
})

describe('a question asked again', () => {
    const before = [
        'Hello, I am Lou. Who is the workshop for: neighbours who come for a repair, or volunteers?',
    ]
    test.each([
        ['Added. My question still stands: neighbours who want a repair, or volunteers?', true],
        ['Is the workshop open on Saturday?', false],
        ['Neighbours come for a repair, volunteers help them.', false],
        ['It is planned.', false],
    ])('%s', (text, again) => {
        expect(asksAgain(text, before)).toBe(again)
    })
    test('is seen where words are not separated', () => {
        expect(
            asksAgain('已添加。工作坊主要面向附近居民还是志愿者？', [
                '你好。工作坊主要面向附近居民，还是志愿者？',
            ])
        ).toBe(true)
    })
})
