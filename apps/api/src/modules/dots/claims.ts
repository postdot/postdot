/* cspell:disable */
/**
 * Checks on an answer before it is kept, without a model: a reminder that was asked for and not
 * made, and something said to be done while its card still waits. They only decide whether the bot
 * is asked to look at its answer again, so a wrong alarm costs a call and changes nothing.
 */

const asksReminder = [
    /\bremind (?:me|us)\b|\bset (?:me )?a reminder\b/iu,
    /\brappell?e[sz]?[- ]?(?:le |la |les )?(?:moi|nous)\b|\b(?:me|nous) rappell?er(?:as)?\b|\bfais[- ]moi (?:un )?rappel\b|\bmets?[- ](?:moi |m['’]en )?un rappel\b/iu,
    /\brecu[eé]rd[ae](?:me|nos|melo)\b|\brecu[eé]rdeme\b|\b(?:me|nos) recuerd[ae]s?\b/iu,
    /\berinner\w* (?:Sie |du )?(?:mich|uns)\b/iu,
    /\bricorda(?:mi|ci|melo)\b|\b(?:mi|ci) ricord[ia]\b/iu,
    /\blembr[ae][- ]?(?:me|nos)\b|\bme lembr[ae]\b|\brelembre[- ]me\b/iu,
    /\bherinner (?:me|mij|ons)\b/iu,
    /\bprzypomnij mi\b|\bprzypomnie[ćc] mi\b|\bmi przypomnie[ćc]\b/iu,
    /напомни(?:те)?(?:\s|$)/iu,
    /hatırlat/iu,
    /\bingatkan (?:saya|aku|kami)\b/iu,
    /nhắc (?:tôi|mình|em|anh|chị|lại)/iu,
    /เตือน(?:ฉัน|ผม|เรา|ด้วย|ให้)/u,
    /याद दिला/u,
    /ذك[ّ]?رني|ذك[ّ]?ريني/u,
    /یادآوری کن|یادم بنداز|یادم بیار/u,
    /یاد دلا/u,
    /リマインド|思い出させて/u,
    /提醒我|提醒一下/u,
    /리마인드|상기시켜|알림 (?:해|맞춰|설정)/u,
]

/** The word for a post in each language: the bot is only asked to look at its answer again. */
const namesPost = [
    /\b(?:posts?|poste[sn]?|publicaci[oó]n|publica[çc][ãa]o|beitrag|bericht|wpis\w*|postingan|unggahan)\b/iu,
    /(?:пост|gönderi|bài (?:viết|đăng)|โพสต์|पोस्ट|منشور|پست|پوسٹ|投稿|帖子|贴文|게시물|포스트)/iu,
]
/** Whether the person speaks of a post in what they ask. */
export const asksForPost = (text: string): boolean => namesPost.some(pattern => pattern.test(text))

/** Whether the person asks to be reminded of something. */
export const asksForReminder = (text: string): boolean =>
    asksReminder.some(pattern => pattern.test(text))

/** A sentence that opens by saying it is done, and the words that make it something else. */
const done: readonly (readonly [says: RegExp, unless: RegExp])[] = [
    [
        /^(?:(?:ok|okay|done|sure|yes|right|great|perfect)[,!: ]+)*(?:(?:it|that|this|the post|everything)(?:['’]s| is| has been| was)? (?:now |all |already )?|i(?:['’]ve| have)? (?:just )?(?:it )?|both |all )?(?:re)?(?:scheduled|planned|moved|postponed|published|posted|sent|queued)\b/iu,
        /\b(?:card|accept|approve|approval|draft|once|if|when|waiting|will)\b/iu,
    ],
    [
        /^(?:(?:ok|oui|voilà|parfait|d['’]accord|c['’]est bon)[,!: ]+)*(?:c['’]est (?:bien )?|(?:il|elle|le post|la publication|tout|ça) est (?:bien |maintenant )?|(?:ils|elles|les posts|les deux) sont (?:bien |maintenant )?|(?:je l['’]ai|je les ai|j['’]ai (?:tout )?) ?(?:bien )?)?(?:re)?(?:(?:planifi|programm|décal|déplac|report|avanc|publi|post|envoy|cal)ée?s?|(?:re)?mise?s? (?:à|au|pour)|partie?s?|retour (?:à|au))(?!\p{L})/iu,
        /carte|accept|valid|brouillon|attend|propos|\bsi\b|dès que|quand|une fois|pas encore|n['’]est/iu,
    ],
    [
        /^(?:(?:ok|sí|vale|listo|perfecto)[,!: ]+)*(?:(?:está|queda|lo he|la he|los he|ya está) (?:ya )?)?(?:re)?(?:programad|planificad|movid|aplazad|publicad|enviad|pasad)[oa]s?\b/iu,
        /tarjeta|acept|aprueb|borrador|\bsi\b|cuando|propuest|todavía no|aún no/iu,
    ],
    [
        /^(?:(?:ok|ja|gut|erledigt)[,!: ]+)*(?:(?:ist|sind|(?:der|das|die) \w+ ist|es ist|ich habe (?:es|ihn|sie)) (?:jetzt |nun )?)?(?:.{0,40} )?(?:geplant|verschoben|veröffentlicht|gesendet|eingeplant|verlegt)[.!]?$/iu,
        /karte|annehm|zustimm|entwurf|sobald|wenn|noch nicht|vorschlag|wird/iu,
    ],
    [
        /^(?:(?:ok|sì|fatto|perfetto)[,!: ]+)*(?:(?:è|l['’]ho|li ho|sono) (?:già |ora )?)?(?:ri)?(?:programmat|pianificat|spostat|rimandat|pubblicat|inviat)[oaie]\b/iu,
        /scheda|accett|approv|bozza|\bse\b|quando|appena|propost|non ancora/iu,
    ],
    [
        /^(?:(?:ok|sim|pronto|feito|perfeito)[,!: ]+)*(?:(?:está|ficou|foi|já está) )?(?:re)?(?:programad|agendad|planead|planejad|movid|adiad|publicad|enviad|passad)[oa]s?\b/iu,
        /cartão|aceit|aprov|rascunho|\bse\b|quando|assim que|propost|ainda não/iu,
    ],
    [
        /^(?:(?:ok|ja|klaar|prima)[,!: ]+)*(?:(?:het |hij |de post )?(?:is|staat) (?:nu )?)?(?:.{0,40} )?(?:gepland|ingepland|verplaatst|verzet|gepubliceerd|verstuurd)[.!]?$/iu,
        /kaart|accepteer|goedkeur|concept|zodra|\bals\b|voorstel|nog niet|wordt/iu,
    ],
    [
        /^(?:(?:ok|tak|gotowe)[,!: ]+)*(?:(?:jest|został|już) )*(?:zaplanowan|przełożon|przeniesion|opublikowan|wysłan)\p{L}+/iu,
        /kart|akcept|zatwierd|szkic|jeśli|gdy|propozyc|jeszcze nie/iu,
    ],
    [
        /^(?:(?:ок|да|готово)[,!: ]+)*(?:(?:пост|публикация|всё|уже) )*(?:запланирован|перен[её]с|перенес|опубликован|отправлен|отправил)\p{L}*/iu,
        /карточк|прим|одобр|черновик|если|когда|предлож|ещё не|еще не/iu,
    ],
    [
        /(?:planlandı|taşındı|ertelendi|yayınlandı|gönderildi|taşıdım|planladım)[.!]?$/iu,
        /kart|onay|kabul|taslak|henüz/iu,
    ],
    [
        /^(?:(?:ok|ya|siap|sudah)[,!: ]+)*(?:sudah |telah )(?:dijadwalkan|dipindahkan|diterbitkan|dikirim|ditunda)/iu,
        /kartu|setuju|terima|draf|jika|kalau|belum/iu,
    ],
    [
        /(?:予定しました|移しました|変更しました|公開しました|送信しました|投稿しました)[。！!]?$/u,
        /カード|承認|下書き|まだ|案/u,
    ],
    [
        /^(?:好的?[，,！! ]*)?(?:已(?:经)?)(?:改到|安排|移到|排定|发布|發佈|发送|推迟)/u,
        /卡片|接受|同意|草稿|还没|如果|等/u,
    ],
]
/* cspell:enable */

/** Whether an answer says that something was planned, moved, published or sent. */
export const claimsDone = (text: string): boolean =>
    text
        .split(/(?<=[.!?…])\s+|(?<=[。！？])|\n+/u)
        .map(sentence => sentence.trim())
        .some(sentence =>
            done.some(([says, unless]) => says.test(sentence) && !unless.test(sentence))
        )

const segmenter = new Intl.Segmenter(undefined, { granularity: 'word' })

/** The words that carry a question: short ones say little, except where words are short. */
const wordsOf = (text: string): ReadonlySet<string> =>
    new Set(
        [...segmenter.segment(text.toLowerCase())]
            .filter(item => item.isWordLike === true)
            .map(item => item.segment)
            .filter(
                word =>
                    word.length >= (/^[\p{Script=Latin}\p{Script=Cyrillic}]/u.test(word) ? 4 : 2)
            )
    )

const questionsOf = (text: string): readonly ReadonlySet<string>[] =>
    text
        .split(/(?<=[.!?…؟])\s+|(?<=[。！？])|\n+/u)
        .filter(sentence => /[?？؟]\s*$/u.test(sentence))
        .map(wordsOf)

/** Whether an answer asks again what the bot had asked before, in the same words or nearly. */
export function asksAgain(text: string, before: readonly string[]): boolean {
    const asked = before.flatMap(questionsOf)
    return questionsOf(text).some(question =>
        asked.some(earlier => {
            const shared = [...question].filter(word => earlier.has(word)).length
            return shared >= 3 && shared * 5 >= Math.min(question.size, earlier.size) * 2
        })
    )
}
