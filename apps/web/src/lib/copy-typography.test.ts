import { describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const messagesDirectory = join(import.meta.dir, '../../messages')

interface Rule {
    name: string
    pattern: RegExp
}

function extractMessageStrings(value: unknown): string[] {
    if (typeof value === 'string') return [value]
    if (Array.isArray(value)) {
        const result: string[] = []
        for (const item of value) {
            if (
                item &&
                typeof item === 'object' &&
                'match' in item &&
                item.match &&
                typeof item.match === 'object'
            ) {
                for (const branch of Object.values(item.match as Record<string, unknown>)) {
                    if (typeof branch === 'string') result.push(branch)
                }
            }
        }
        return result
    }
    return []
}

function wholeWord(alternation: string): RegExp {
    return new RegExp(`(?<![\\p{L}\\p{N}_])(?:${alternation})(?![\\p{L}\\p{N}_])`, 'iu')
}

/**
 * A CJK term can sit inside a longer letter run (プロフィール設定, 个人资料设置, 프로필 설정),
 * so each term carries the run around it and the shared boundaries still anchor the match.
 */
function compoundTerms(terms: readonly string[]): RegExp {
    return wholeWord(terms.map(term => `[\\p{L}\\p{N}]*${term}[\\p{L}\\p{N}]*`).join('|'))
}

/* cspell:disable */
// Universal punctuation and formatting rules applied across all Studio locales.
const universalRules: readonly Rule[] = [
    // Owner rule (2026-11-16): people do not type em or en dashes; use a period, colon, comma or hyphen.
    { name: 'em or en dash', pattern: /[\u2013\u2014]/ },
    // Separate sentences instead of joining them with a semicolon.
    { name: 'semicolon sentence chain', pattern: /;\s/u },
    // Exclamation marks add artificial urgency to operational UI text.
    { name: 'exclamation mark', pattern: /[!¡]/u },
    // Decorative emojis do not belong in Studio product copy.
    { name: 'emoji', pattern: /\p{Extended_Pictographic}/u },
    // ASCII triple dots drift from the catalog typographic ellipsis (…).
    { name: 'ASCII ellipsis', pattern: /\.\.\./ },
    // Straight ASCII quotes and apostrophes break typographic consistency inside locales.
    { name: 'straight quote or apostrophe', pattern: /['"]/ },
]

// Explicit, high-precision deny-lists per locale for machine-written tics and register drift.
const localeRules: Record<string, readonly Rule[]> = {
    'en.json': [
        // Inflated SaaS clichés that pad copy without adding product information.
        {
            name: 'inflated wording',
            pattern: wholeWord(
                'seamless(?:ly)?|effortless(?:ly)?|robust|leverage|streamline|powerful|unlock|elevate|delve|crucial|comprehensive|utilize|facilitate'
            ),
        },
        // Chatty filler phrases that belong in support chat, not concise UI labels.
        {
            name: 'filler phrasing',
            pattern: wholeWord("feel free|don[’']t worry|note that|simply|easily|please"),
        },
    ],
    'fr.json': [
        // Inflated phrasing and English calques avoided in French Studio copy.
        {
            name: 'inflated wording or calque',
            pattern: wholeWord(
                'sans effort|fluide(?:ment)?|robuste|optimiser|puissante?s?|exploiter|débloquer|impactante?s?|impacter|en temps réel'
            ),
        },
        // Unneeded politeness or chatty filler in UI labels and descriptions.
        {
            name: 'filler or label politeness',
            pattern: wholeWord("veuillez|n[’']hésitez|facilement|simplement"),
        },
    ],
    'es.json': [
        // Inflated marketing adjectives and filler adverbs avoided in Spanish UI copy.
        {
            name: 'inflated wording or filler',
            pattern: wholeWord(
                'fluido|fluida|sin esfuerzo|robusto|robusta|aprovechar|optimizar|potente|desbloquear|por favor|fácilmente|simplemente|en tiempo real|impactante'
            ),
        },
        // Studio Spanish uses consistent tú; guard against usted pronouns and known usted leaks.
        {
            name: 'formal usted register',
            pattern: wholeWord('usted|ustedes|reduzca|muévalos'),
        },
        // Spanish catalog standardized on curly “…” rather than «…» guillemets.
        {
            name: 'guillemets',
            pattern: /[«»]/,
        },
    ],
    'de.json': [
        // Studio German uses formal Sie everywhere; reject informal du/dein pronouns and imperatives.
        {
            name: 'informal du register',
            pattern: wholeWord(
                'du|dich|dir|dein|deine|deiner|deines|deinem|deinen|euch|euer|eure|eurem|euren|eures|speichere|lade|prüfe|entferne'
            ),
        },
        // Inflated wording and unnecessary politeness filler in German UI labels.
        {
            name: 'inflated wording or filler',
            pattern: wholeWord('nahtlos|mühelos|leistungsstark|freischalten|in Echtzeit|bitte'),
        },
    ],
    'it.json': [
        // Inflated wording and chatty filler avoided in Italian Studio copy.
        {
            name: 'inflated wording or filler',
            pattern: wholeWord(
                'senza sforzo|potenti?|sbloccare|sfruttare|robust[oaie]|in tempo reale|per favore|semplicemente|facilmente|non esitare'
            ),
        },
        // Studio Italian uses informal tu; guard against formal Lei address.
        {
            name: 'formal Lei register',
            pattern: /(?<![\p{L}\p{N}_])(?:Lei|La preghiamo)(?![\p{L}\p{N}_])/u,
        },
        // Italian catalog uses curly “…” quotes rather than «…» guillemets.
        {
            name: 'guillemets',
            pattern: /[«»]/,
        },
    ],
    'pt.json': [
        // Inflated wording and chatty filler avoided in Portuguese Studio copy.
        {
            name: 'inflated wording or filler',
            pattern: wholeWord(
                'sem esforço|robusto|alavancar|otimizar|poderoso|desbloquear|em tempo real|impactante|por favor|simplesmente|facilmente|não hesite'
            ),
        },
    ],
    'nl.json': [
        // Inflated wording and chatty filler avoided in Dutch Studio copy.
        {
            name: 'inflated wording or filler',
            pattern: wholeWord(
                'moeiteloos|naadloos|robuust|krachtig|ontgrendelen|meeslepend|cruciaal|uitputtend|benutten|stroomlijnen|faciliteren|gebruikmaken van|eenvoudigweg|gemakkelijk|in realtime|impactvol|alstublieft|voel je vrij|maak je geen zorgen|merk op'
            ),
        },
        // Studio Dutch uses informal je; guard against formal u address.
        {
            name: 'formal u address',
            pattern: wholeWord('u|uw|uwe'),
        },
    ],
    'pl.json': [
        // Inflated wording and chatty filler avoided in Polish Studio copy.
        {
            name: 'inflated wording or filler',
            pattern: wholeWord(
                'bez wysiłku|płynnie|bezproblemowo|potężn\\w*|odblokow\\w*|wszechstronn\\w*|wyczerpuj\\w*|usprawni\\w*|proszę|po prostu|nie martw się'
            ),
        },
        // Studio Polish addresses the user directly; guard against formal Pan/Pani address.
        {
            name: 'formal Pan/Pani address',
            pattern: wholeWord('Pan|Pani|Państwo|Państwa|Państwu|Państwem'),
        },
    ],
    'ja.json': [
        // Inflated wording avoided in Japanese Studio copy. CJK has no word spaces, so the
        // letter run around each term keeps the shared boundary guard useful.
        {
            name: 'inflated wording or filler',
            pattern: compoundTerms([
                'シームレス',
                '簡単',
                '強力',
                '革新的',
                '完璧',
                '手軽',
                'スムーズ',
                '自在',
                'ぜひ',
                'まさに',
            ]),
        },
    ],
    'zh.json': [
        // Inflated wording avoided in Simplified Chinese Studio copy.
        {
            name: 'inflated wording or filler',
            pattern: compoundTerms([
                '无缝',
                '轻松',
                '强大',
                '一键',
                '极致',
                '赋能',
                '流畅',
                '焕新',
                '完美',
                '超强',
            ]),
        },
        // Studio Chinese addresses the user as 你; guard against formal 您.
        { name: 'formal 您 address', pattern: /您/u },
    ],
    'ko.json': [
        // Inflated wording avoided in Korean Studio copy.
        {
            name: 'inflated wording or filler',
            pattern: compoundTerms([
                '완벽',
                '간편',
                '강력',
                '손쉽',
                '매끄럽',
                '혁신',
                '무제한',
                '그냥',
            ]),
        },
    ],
    'id.json': [
        // Inflated wording and chatty filler avoided in Indonesian Studio copy.
        {
            name: 'inflated wording or filler',
            pattern: wholeWord(
                'mulus|canggih|seamless|powerful|dengan mudah|tanpa hambatan|jangan khawatir|tentu saja'
            ),
        },
    ],
    'ru.json': [
        // Inflated wording and filler avoided in Russian Studio copy.
        {
            name: 'inflated wording or filler',
            pattern: wholeWord(
                'бесшовн\\w*|без усилий|мощн\\w*|оптимизир\\w*|в режиме реального времени|просто нажмите'
            ),
        },
        // Studio Russian addresses the user with вы; guard against informal ты forms.
        {
            name: 'informal ты register',
            pattern: wholeWord(
                'ты|тебя|тебе|твой|твоя|твоё|твое|твои|твоего|твоей|твоему|твоим|твоих|твоими'
            ),
        },
    ],
    'tr.json': [
        // Inflated wording avoided in Turkish Studio copy.
        {
            name: 'inflated wording or filler',
            pattern: wholeWord(
                'sorunsuz|kusursuz|güçlü|seamless|powerful|zahmetsiz|tek tıkla|gerçek zamanlı'
            ),
        },
    ],
    'vi.json': [
        // Inflated wording avoided in Vietnamese Studio copy.
        {
            name: 'inflated wording or filler',
            pattern: wholeWord('mượt mà|mạnh mẽ|liền mạch|dễ dàng|chỉ một cú nhấp|hoàn hảo'),
        },
        // Studio Vietnamese addresses the reader as bạn; guard against the formal address.
        { name: 'formal quý khách address', pattern: wholeWord('quý khách|quý vị') },
    ],
    'th.json': [
        // Inflated wording avoided in Thai Studio copy. Thai has no word spaces, so the
        // letter run around each term keeps the shared boundary guard useful.
        {
            name: 'inflated wording or filler',
            pattern: compoundTerms([
                'ไร้รอยต่อ',
                'ทรงพลัง',
                'ง่ายดาย',
                'เหนือชั้น',
                'เพียงคลิกเดียว',
                'อย่างไร้ที่ติ',
            ]),
        },
        // Thai also has no word spaces, so ท่าน needs the vowel guard: เท่านั้น means "only".
        { name: 'formal ท่าน address', pattern: /(?<!เ)ท่าน/u },
    ],
    'hi.json': [
        // Inflated wording avoided in Hindi Studio copy. Combining marks sit outside \p{L},
        // so the guard names \p{M} as well and keeps matras inside the word.
        {
            name: 'inflated wording or filler',
            pattern:
                /(?<![\p{L}\p{M}\p{N}_])(?:सहज|शक्तिशाली|अभूतपूर्व|बेजोड़|एक क्लिक में|आसानी से)(?![\p{L}\p{M}\p{N}_])/iu,
        },
        // Studio Hindi addresses the reader with आप; guard against informal तुम forms.
        {
            name: 'informal तुम register',
            pattern:
                /(?<![\p{L}\p{M}\p{N}_])(?:तुम|तुम्हारा|तुम्हारी|तुम्हारे|तुम्हें|तू)(?![\p{L}\p{M}\p{N}_])/iu,
        },
    ],
    'pt-pt.json': [
        // European Portuguese: the Brazilian lexical choices are register drift, not preferences.
        // Bare "arquivo" stays allowed because it is the European word for an archive; only the
        // Brazilian sense, a file, would be wrong, and that is unobservable from the noun alone.
        {
            name: 'Brazilian Portuguese wording',
            pattern: wholeWord(
                'salvar|excluir|excluíd[oa]s?|telas?|senhas?|celular(?:es)?|aplicativos?|cadastr(?:o|ar|os|ado|ada)|gerenciar|gerenciado|a gente'
            ),
        },
        // European Portuguese expresses progress with a + infinitive, never the gerund.
        {
            name: 'Brazilian gerund progressive',
            pattern: wholeWord(
                'carregando|salvando|excluindo|publicando|enviando|processando|conectando|adicionando'
            ),
        },
        // Inflated wording and chatty filler avoided in European Portuguese Studio copy.
        {
            name: 'inflated wording or filler',
            pattern: wholeWord(
                'sem esforço|robusto|alavancar|otimizar|poderoso|desbloquear|em tempo real|impactante|por favor|simplesmente|facilmente|não hesite'
            ),
        },
    ],
    'ar.json': [
        // Inflated wording avoided in Arabic Studio copy.
        {
            name: 'inflated wording or filler',
            pattern: wholeWord('بسهولة|بسلاسة|بدون عناء|لا مثيل له|ثوري|مبتكر|فائق'),
        },
        // Arabic copy carries Arabic punctuation. Latin marks are register drift.
        { name: 'Latin comma', pattern: /,\s/u },
        { name: 'Latin question mark', pattern: /\?/u },
    ],
    'fa.json': [
        // Inflated wording avoided in Persian Studio copy.
        {
            name: 'inflated wording or filler',
            pattern: wholeWord('به‌سادگی|قدرتمند|بی‌نظیر|یک‌کلیک|بدون زحمت'),
        },
        // Persian copy carries Persian punctuation. Latin marks are register drift.
        { name: 'Latin comma', pattern: /,\s/u },
        { name: 'Latin question mark', pattern: /\?/u },
    ],
    'ur.json': [
        // Inflated wording avoided in Urdu Studio copy.
        {
            name: 'inflated wording or filler',
            pattern: wholeWord('آسانی سے|طاقتور|بے مثال|ایک کلک'),
        },
        // Urdu copy carries Urdu punctuation. Latin marks are register drift.
        { name: 'Latin comma', pattern: /,\s/u },
        { name: 'Latin question mark', pattern: /\?/u },
    ],
}
/* cspell:enable */

describe('Studio copy typography', () => {
    for (const file of readdirSync(messagesDirectory).filter(name => name.endsWith('.json'))) {
        test(`${file} satisfies typography and anti-slop guard rules`, () => {
            const catalog = JSON.parse(
                readFileSync(join(messagesDirectory, file), 'utf8')
            ) as Record<string, unknown>
            const rules = [...universalRules, ...(localeRules[file] ?? [])]
            const offending: string[] = []

            for (const [key, rawValue] of Object.entries(catalog)) {
                if (key === '$schema') continue
                for (const text of extractMessageStrings(rawValue)) {
                    const sanitized = text.replace(/\{[^}]+\}/g, ' ')
                    for (const rule of rules) {
                        // A Matrix room ID starts with a literal ! as data, not punctuation.
                        if (
                            rule.name === 'exclamation mark' &&
                            key === 'provider_matrix_room_placeholder'
                        )
                            continue
                        // The question mark is literal data here: the shortcut key the reader
                        // types, and the character a URL segment may not contain.
                        if (
                            rule.name === 'Latin question mark' &&
                            (key === 'search_shortcuts_hint' || key === 'request_invalid')
                        )
                            continue
                        if (rule.pattern.test(sanitized)) {
                            offending.push(`${key} [${rule.name}]: ${text}`)
                        }
                    }
                }
            }

            expect(offending).toEqual([])
        })
    }
})
