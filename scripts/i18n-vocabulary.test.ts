import { describe, expect, test } from 'bun:test'

import {
    extractMessageStrings,
    findVocabularyViolations,
    stripPlaceholders,
    validateAllowlist,
} from './i18n-vocabulary'

describe('i18n-vocabulary guard', () => {
    test('extracts string values and plural match values', () => {
        expect(extractMessageStrings('Plain text')).toEqual(['Plain text'])
        expect(
            extractMessageStrings([
                {
                    declarations: ['input count', 'local countPlural = count: plural'],
                    selectors: ['countPlural'],
                    match: {
                        'countPlural=one': '{count} channel',
                        'countPlural=other': '{count} channels',
                    },
                },
            ])
        ).toEqual(['{count} channel', '{count} channels'])
    })

    test('ignores interpolation variable names while catching rendered terms', () => {
        expect(stripPlaceholders('{target} media in this channel · {source} in the post')).toBe(
            '  media in this channel ·   in the post'
        )
        const emptyAllowlist = new Map<string, string>()
        expect(
            findVocabularyViolations(
                'en',
                {
                    source_review_media: '{target} media in this channel · {source} in the post',
                },
                emptyAllowlist
            )
        ).toEqual([])
    })

    test('matches banned terms case-insensitively on Unicode word boundaries', () => {
        const emptyAllowlist = new Map<string, string>()
        const enViolations = findVocabularyViolations(
            'en',
            {
                ok_substring: 'Targeting and profiling are distinct from the banned nouns',
                bad_plural: [
                    {
                        match: {
                            one: '{count} Target',
                            other: '{count} targets',
                        },
                    },
                ],
                bad_json: 'Paste JSON here',
            },
            emptyAllowlist
        )
        expect(enViolations.map(v => `${v.key}:${v.value}`)).toEqual([
            'bad_plural:{count} Target',
            'bad_plural:{count} targets',
            'bad_json:Paste JSON here',
        ])

        /* cspell:disable */
        const frViolations = findVocabularyViolations(
            'fr',
            {
                fr_rev: 'Révision 2',
                fr_tag: 'Gérer les tags',
                fr_ws: 'Mon workspace',
            },
            emptyAllowlist
        )
        const itViolations = findVocabularyViolations(
            'it',
            {
                it_profile: 'Profilo del canale',
                it_review: 'Richiede revisione',
                it_json: 'Incolla il JSON',
            },
            emptyAllowlist
        )
        /* cspell:disable */
        const ptViolations = findVocabularyViolations(
            'pt',
            {
                pt_profile: 'Perfil do canal',
                pt_instance: 'Esta instância do Postdot',
                pt_review: 'Precisa de revisão',
                pt_json: 'Cole o JSON',
            },
            emptyAllowlist
        )
        /* cspell:disable */
        const nlViolations = findVocabularyViolations(
            'nl',
            {
                nl_profile: 'Profiel van het kanaal',
                nl_instance: 'Deze instantie van Postdot',
                nl_review: 'Controle vereist',
                nl_json: 'Plak de JSON',
            },
            emptyAllowlist
        )
        /* cspell:disable */
        const plViolations = findVocabularyViolations(
            'pl',
            {
                pl_profile: 'Profil kanału',
                pl_instance: 'Ta instancja Postdot',
                pl_review: 'Wymagany przegląd',
                pl_json: 'Wklej JSON',
            },
            emptyAllowlist
        )
        const jaViolations = findVocabularyViolations(
            'ja',
            {
                ja_profile: 'チャンネルのプロフィール設定',
                ja_target: 'ターゲットを選択',
                ja_instance: 'このPostdotのインスタンス',
                ja_review: '確認が必要です',
                ja_source: 'ソースURL',
            },
            emptyAllowlist
        )
        const zhViolations = findVocabularyViolations(
            'zh',
            {
                zh_profile: '渠道的个人资料设置',
                zh_target: '选择目标',
                zh_instance: '此 Postdot 实例',
                zh_review: '需要确认',
                zh_source: '来源网址',
            },
            emptyAllowlist
        )
        const koViolations = findVocabularyViolations(
            'ko',
            {
                ko_profile: '채널 프로필 설정',
                ko_target: '대상을 선택하세요',
                ko_instance: '이 Postdot 인스턴스',
                ko_review: '확인이 필요합니다',
                ko_source: '소스 URL',
            },
            emptyAllowlist
        )
        const idViolations = findVocabularyViolations(
            'id',
            {
                id_profile: 'Pengaturan profil kanal',
                id_target: 'Pilih target',
                id_instance: 'Instance Postdot ini',
                id_review: 'Perlu ditinjau',
                id_source: 'URL sumber',
            },
            emptyAllowlist
        )
        const ruViolations = findVocabularyViolations(
            'ru',
            {
                ru_payload: 'Вставьте пейлоад запроса',
                ru_runtime: 'Значение рантайма',
                ru_json: 'Скопируйте JSON',
                ru_instance: 'Этот экземпляр Postdot',
            },
            emptyAllowlist
        )
        const trViolations = findVocabularyViolations(
            'tr',
            {
                tr_payload: 'İstek payload alanını doldurun',
                tr_runtime: 'Runtime değerini kontrol edin',
                tr_schema: 'Şema dosyasını açın',
                tr_target: 'Hedef kitleyi seçin',
            },
            emptyAllowlist
        )
        const viViolations = findVocabularyViolations(
            'vi',
            {
                vi_payload: 'Dán payload vào yêu cầu',
                vi_snapshot: 'Bản snapshot cũ',
                vi_json: 'Tệp JSON',
                vi_target: 'Chọn đối tượng',
            },
            emptyAllowlist
        )
        const thViolations = findVocabularyViolations(
            'th',
            {
                th_payload: 'วาง เพย์โหลด ในคำขอ',
                th_runtime: 'ค่า รันไทม์ ของเซิร์ฟเวอร์',
                th_channel: 'ช่องทางนี้เผยแพร่ทันที',
            },
            emptyAllowlist
        )
        const hiViolations = findVocabularyViolations(
            'hi',
            {
                hi_payload: 'अनुरोध में पेलोड डालें',
                hi_schema: 'स्कीमा फ़ाइल खोलें',
                hi_json: 'JSON फ़ाइल',
                hi_target: 'लक्षित दर्शक चुनें',
            },
            emptyAllowlist
        )
        const ptPortugalViolations = findVocabularyViolations(
            'pt-pt',
            {
                pt_portugal_profile: 'Perfil do canal',
                pt_portugal_instance: 'Esta instância do Postdot',
                pt_portugal_review: 'Precisa de revisão',
                pt_portugal_json: 'Cole o JSON',
            },
            emptyAllowlist
        )
        const arViolations = findVocabularyViolations(
            'ar',
            {
                ar_profile: 'الملف الشخصي للقناة',
                ar_target: 'هدف الحملة',
                ar_review: 'يحتاج إلى مراجعة',
                ar_json: 'ملف JSON',
            },
            emptyAllowlist
        )
        const faViolations = findVocabularyViolations(
            'fa',
            {
                fa_profile: 'پروفایل کانال',
                fa_schema: 'فایل طرحواره را باز کنید',
                fa_review: 'نیازمند بازبینی',
                fa_json: 'JSON را جای‌گذاری کنید',
            },
            emptyAllowlist
        )
        const urViolations = findVocabularyViolations(
            'ur',
            {
                ur_profile: 'چینل کا پروفائل',
                ur_payload: 'درخواست میں پے لوڈ ڈالیں',
                ur_review: 'جائزے کی ضرورت ہے',
                ur_json: 'JSON فائل',
            },
            emptyAllowlist
        )
        /* cspell:enable */
        expect(frViolations.map(v => v.key)).toEqual(['fr_rev', 'fr_tag', 'fr_ws'])
        expect(itViolations.map(v => v.key)).toEqual(['it_profile', 'it_json'])
        // The Portuguese word for review stays allowed; the word for instance never names Postdot.
        expect(ptViolations.map(v => v.key)).toEqual(['pt_profile', 'pt_instance', 'pt_json'])
        // The Dutch word for review stays allowed; the word for instance never names Postdot.
        expect(nlViolations.map(v => v.key)).toEqual(['nl_profile', 'nl_instance', 'nl_json'])
        // The Polish word for review stays allowed; the word for instance never names Postdot.
        expect(plViolations.map(v => v.key)).toEqual(['pl_profile', 'pl_instance', 'pl_json'])
        // CJK terms are matched inside a longer letter run, so a compound still counts.
        expect(jaViolations.map(v => v.key)).toEqual([
            'ja_profile',
            'ja_target',
            'ja_instance',
            'ja_source',
        ])
        expect(zhViolations.map(v => v.key)).toEqual([
            'zh_profile',
            'zh_target',
            'zh_instance',
            'zh_source',
        ])
        expect(koViolations.map(v => v.key)).toEqual([
            'ko_profile',
            'ko_target',
            'ko_instance',
            'ko_source',
        ])
        // The Indonesian word for review is not a banned term.
        expect(idViolations.map(v => v.key)).toEqual([
            'id_profile',
            'id_target',
            'id_instance',
            'id_source',
        ])
        // Russian keeps the word for a copy of an installation readable while banning jargon.
        expect(ruViolations.map(v => v.key)).toEqual(['ru_payload', 'ru_runtime', 'ru_json'])
        // Turkish names the audience with its own phrase, so only delivery jargon fails here.
        expect(trViolations.map(v => v.key)).toEqual(['tr_payload', 'tr_runtime', 'tr_schema'])
        expect(viViolations.map(v => v.key)).toEqual(['vi_payload', 'vi_snapshot', 'vi_json'])
        expect(thViolations.map(v => v.key)).toEqual(['th_payload', 'th_runtime'])
        expect(hiViolations.map(v => v.key)).toEqual(['hi_payload', 'hi_schema', 'hi_json'])
        // European Portuguese shares the Portuguese bans and the same review-word exception.
        expect(ptPortugalViolations.map(v => v.key)).toEqual([
            'pt_portugal_profile',
            'pt_portugal_instance',
            'pt_portugal_json',
        ])
        // Arabic keeps its own words for review; only the schema senses are banned.
        expect(arViolations.map(v => v.key)).toEqual(['ar_profile', 'ar_target', 'ar_json'])
        expect(faViolations.map(v => v.key)).toEqual(['fa_profile', 'fa_schema', 'fa_json'])
        expect(urViolations.map(v => v.key)).toEqual(['ur_profile', 'ur_payload', 'ur_json'])
    })

    test('honors allowlist entries and requires non-empty reasons', () => {
        const allowlist = new Map([['account_profile', 'Account settings user profile']])
        expect(
            findVocabularyViolations(
                'en',
                {
                    account_profile: 'Profile',
                    channel_thing: 'Channel profile',
                },
                allowlist
            ).map(v => v.key)
        ).toEqual(['channel_thing'])

        expect(() => validateAllowlist(new Map([['bad_key', '   ']]))).toThrow(
            /must include a non-empty reason/
        )
    })
})
