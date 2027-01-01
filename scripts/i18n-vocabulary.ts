import { resolve } from 'node:path'

interface InlangSettings {
    baseLocale: string
    locales: string[]
}

export type MessageCatalog = Record<string, unknown>

export interface VocabularyViolation {
    locale: string
    key: string
    value: string
    matches: string[]
}

const rootDirectory = resolve(import.meta.dir, '..')
const webDirectory = resolve(rootDirectory, 'apps/web')
const settingsPath = resolve(webDirectory, 'project.inlang/settings.json')
const messagesDirectory = resolve(webDirectory, 'messages')

/* cspell:disable */
/**
 * CJK copy has no word spaces, so a banned term rarely stands alone: it sits inside a
 * longer letter run such as 個人資料設定. Wrapping each term in a letter run lets the
 * shared word-boundary guard still match the compound, because the match can only start
 * where the left boundary holds.
 */
function cjkTerms(terms: readonly string[]): readonly string[] {
    return terms.map(term => `[\\p{L}\\p{N}]*${term}[\\p{L}\\p{N}]*`)
}

/**
 * Korean separates words with spaces but attaches particles to the noun (프로필을), so the
 * term only needs the trailing letter run. A leading run would also swallow a longer native
 * word such as 리소스 (resource).
 */
function cjkSuffixTerms(terms: readonly string[]): readonly string[] {
    return terms.map(term => `${term}[\\p{L}\\p{N}]*`)
}

const BANNED_PATTERNS_BY_LOCALE: Record<string, readonly string[]> = {
    en: [
        'profiles?',
        'targets?',
        'payloads?',
        'contracts?',
        'revisions?',
        'rebas(?:e|ed|es|ing)',
        'promot(?:e|ed|es|ing|ions?)',
        'snapshots?',
        'runtimes?',
        'workers?',
        'reconcil(?:e|ed|es|ing|iation)',
        'claim(?:ed|ing|s|able)?',
        'graphemes?',
        'escape hatch(?:es)?',
        'json',
        'schemas?',
        'bindings?',
        'capabilit(?:y|ies)',
        'ambiguous',
        'outcomes?',
        'sources?',
        'destinations?',
        'instances?',
        'provider applications?',
        'oauth applications?',
        'mime',
        'weighted(?: characters?)?',
        'uncertain',
        'manual delivery',
        'due manual work',
        'overrides?',
        'queued',
        'compositions?',
    ],
    fr: [
        'profils?',
        'cibles?',
        'payloads?',
        'charges? utiles?',
        'contrats?',
        'r[eé]visions?',
        'rebas(?:e|er|[eé]e?s?|age)',
        'promouvoir',
        'promotions?',
        'promu(?:e|s|es)?',
        'instantan[eé]e?s?',
        'snapshots?',
        'runtimes?',
        'workers?',
        'r[eé]concili(?:er|[eé]e?s?|ation)',
        'r[eé]clam(?:er|[eé]e?s?)',
        'revendiqu(?:er|[eé]e?s?)',
        'graph[eè]mes?',
        'json',
        'sch[eé]mas?',
        'liaisons?',
        'bindings?',
        'capacit[eé]s?',
        'ambig(?:u|u[eë]s?|us)',
        'incertaine?s?',
        'sources?',
        'destinations?',
        'instances?',
        'applications? fournisseur',
        'applications? oauth',
        'mime',
        'workspaces?',
        'tags?',
        'caract[eè]res? pond[eé]r[eé]s?',
        'pond[eé]r[eé]e?s?',
        'surcharges?',
        'overrides?',
        'en file',
        'compositions?',
    ],
    es: [
        'perfiles?',
        'objetivos?',
        'destinos?',
        'payloads?',
        'cargas? [uú]tiles?',
        'contratos?',
        'revisiones',
        'revisi[oó]n\\s+de\\s+destino',
        '^\\s*revisi[oó]n\\s*$',
        'rebas(?:e|ar|ado|ada|ando)',
        'promover',
        'promociones?',
        'promoci[oó]n',
        'promovido(?:s|a|as)?',
        'instant[aá]neas?',
        'snapshots?',
        'runtimes?',
        'workers?',
        'reconcili(?:ar|ado|ada|aci[oó]n)',
        'reclam(?:ar|ado|ada)',
        'grafemas?',
        'json',
        'esquemas?',
        'vinculaciones?',
        'enlaces? de campo',
        'bindings?',
        'capacidades?',
        'ambigu[oa]s?',
        'inciert[oa]s?',
        'or[ií]genes',
        'origen',
        'fuentes?',
        'instancias?',
        'aplicaciones? de proveedor',
        'aplicaciones? del proveedor',
        'aplicaciones? oauth',
        'aplicaci[oó]n de proveedor',
        'aplicaci[oó]n del proveedor',
        'aplicaci[oó]n oauth',
        'mime',
        'workspaces?',
        'caracteres ponderados',
        'ponderad[oa]s?',
        'sustituciones?',
        'en cola',
        'composici[oó]n',
        'composiciones',
    ],
    de: [
        'profil(?:e|s|en)?',
        'kanalprofil(?:e|s|en)?',
        'profil[äa]nderung(?:en)?',
        'ziel(?:e|s|en|es)?',
        'zielinhalt(?:e|s|en)?',
        'zielvertrag',
        'zielfelder(?:n)?',
        'zielrevision(?:en)?',
        'zielauswirkung(?:en)?',
        'zielsicher(?:e|er|es|en)?',
        'payloads?',
        'bereitstellungs-payload',
        'vertr[aä]ge?',
        'kanalvertrag',
        'webhook-vertrag',
        'revision(?:en)?',
        'rebas(?:e|en|ed)',
        'hochstuf(?:e|en|ung|te)',
        'hochgestuft',
        'bef[oö]rder(?:n|t|ung)',
        'promotion',
        'snapshots?',
        'test-snapshot',
        'momentaufnahmen?',
        'runtimes?',
        'runtime-vertrag',
        'workers?',
        'abgleich(?:en)?',
        'abgeglichen',
        'beanspruch(?:en|t|ung)',
        'graphem(?:e|en)?',
        'json',
        'schem(?:a|ata|en)',
        'inhaltsschema',
        'schema-[a-zäöüß-]+',
        'bindings?',
        'feldverkn[uü]pfung(?:en)?',
        'verkn[uü]pfung(?:en)?',
        'f[aä]higkeit(?:en)?',
        'mehrdeutig(?:e|en|er|es)?',
        'ambig(?:e|en)?',
        'ungewiss(?:e|en|er|es)?',
        'quell(?:e|en|dokument|inhalt(?:e|en)?|beitrag|modus|text)',
        'wertequelle',
        'instanz(?:en)?',
        'instanzadministrator',
        'instanzbenutzer',
        'instanz-url',
        'instanz-ursprung',
        'anbieter-apps?',
        'anbieter-anwendung(?:en)?',
        'anbieteranwendung(?:en)?',
        'provider-apps?',
        'oauth-apps?',
        'oauth-anwendung(?:en)?',
        'mime',
        'mime-typen',
        'gewichtete(?: zeichen)?',
        'in die warteschlange eingereiht',
        'zusammensetzung(?:en)?',
        'workspaces?(?:-[a-zäöüß-]+)?',
    ],
    // Revisione means review in Italian, so it stays allowed.
    it: [
        'profil[oi]',
        'obiettiv[oi]',
        'destinazion[ei]',
        'payloads?',
        'contratt[oi]',
        'rebas(?:e|are|ato|ata)',
        'promuover[ei]',
        'promozion[ei]',
        'promoss[oaie]',
        'istantane[ae]',
        'snapshots?',
        'runtimes?',
        'workers?',
        'riconcili(?:are|at[oaie]|azion[ei])',
        'grafem[ai]',
        'json',
        'schem[ai]',
        'bindings?',
        'capacit[aà]',
        'ambigu[oaie]',
        'incert[oaie]',
        'fonti?',
        'istanz[ae]',
        'applicazion[ei] (?:del |dei )?provider',
        'applicazion[ei] oauth',
        'mime',
        'workspaces?',
        'caratteri ponderati',
        'ponderat[oaie]',
        'overrides?',
        'in coda',
        'composizion[ei]',
    ],
    // Revisão means review in Portuguese, so it stays allowed except as a
    // standalone noun naming a channel version; Postdot is an instalação.
    pt: [
        'perf(?:il|is)',
        'alvos?',
        'destinos?',
        'payloads?',
        'cargas? úteis?',
        'contratos?',
        'revisão\\s+de\\s+canal',
        '^\\s*revisão\\s*$',
        'rebas(?:e|ar|ado|ada|ando)',
        'promover',
        'promoções?',
        'promoção',
        'promovido(?:s|a|as)?',
        'instantâne[oa]s?',
        'snapshots?',
        'runtimes?',
        'workers?',
        'reconcili(?:ar|ado|ada|ação)',
        'grafemas?',
        'json',
        'esquemas?',
        'bindings?',
        'capacidades?',
        'ambígu[oa]s?',
        'incert[oa]s?',
        'orig(?:em|ens)',
        'fontes?',
        'instâncias?',
        'aplicações? do provedor',
        'aplicações? oauth',
        'aplicação do provedor',
        'aplicação oauth',
        'mime',
        'workspaces?',
        'caracteres ponderados',
        'ponderad[oa]s?',
        'substituições?',
        'composições?',
        'composição',
    ],
    // Controle means review in Dutch, so it stays allowed; Postdot is an installatie.
    nl: [
        'profiel(?:en)?',
        'targets?',
        'doelwitten?',
        'bestemming(?:en)?',
        'payloads?',
        'contracten?',
        'revisie\\s+van\\s+kanaal',
        '^\\s*revisie\\s*$',
        'revis(?:ie|ies)',
        'rebas(?:e|en|ed|ing)',
        'herbas(?:e|eren)',
        'promoveren',
        'promotie(?:s)?',
        'promotioneel',
        'gepromoveerd',
        'snapshots?',
        'momentopnamen?',
        'runtimes?',
        'workers?',
        'reconcil\\w*',
        'grafemen?',
        'json',
        'schema(?:’s|s)?',
        'bindings?',
        'capaciteiten?',
        'ambigu\\w*',
        'dubbelzinnig\\w*',
        'onzeker\\w*',
        'instantie(?:s)?',
        'provider-apps?',
        'providerapplicaties?',
        'oauth-apps?',
        'oauth-applicaties?',
        'mime',
        'workspaces?',
        'gewogen\\w*',
        'overschrijvingen?',
        'overrides?',
        'composities?',
    ],
    // Przegląd means review in Polish, so it stays allowed; Postdot is an instalacja.
    pl: [
        'profil\\w*',
        'cel(?:e|ów|om|ach)',
        'miejsca? docelow\\w*',
        'destynacj\\w*',
        'payloads?',
        'ładunk\\w*',
        'umow\\w*',
        'kontrakt\\w*',
        'rewizj\\w*',
        'rebas\\w*',
        'promow\\w*',
        'migawk\\w*',
        'snapshots?',
        'runtimes?',
        'worker\\w*',
        'uzgodn\\w*',
        'reconcil\\w*',
        'grafem\\w*',
        'json',
        'schemat\\w*',
        'wiązań|wiązani\\w*',
        'bindings?',
        'zdolności\\w*',
        'niejednoznaczn\\w*',
        'niepewn\\w*',
        'instancj\\w*',
        'aplikacj\\w* dostawc\\w*',
        'aplikacj\\w* oauth',
        'provider-apps?',
        'oauth-aplikacj\\w*',
        'mime',
        'workspaces?',
        'ważon\\w*',
        'nadpis\\w*',
        'overrides?',
        'kompozycj\\w*',
        'roszczeni\\w*',
    ],
    // Japanese names a channel, never a target. CJK text has no spaces, so the guard
    // takes the surrounding letter run and matches a compound as well as the bare term.
    ja: [
        ...cjkTerms([
            'プロフィール',
            'ターゲット',
            '宛先',
            '送信先',
            'デスティネーション',
            'ペイロード',
            'コントラクト',
            '契約',
            'リビジョン',
            'リベース',
            'プロモート',
            'スナップショット',
            'ランタイム',
            'ワーカー',
            'クレーム',
            'グラフェム',
            '書記素',
            '重み付き文字',
            'スキーマ',
            'バインディング',
            'ケイパビリティ',
            '曖昧',
            'アウトカム',
            'インスタンス',
            'プロバイダーアプリ',
            'OAuthアプリ',
            'OAuth アプリ',
            'オーバーライド',
            '手動配信',
            'json',
            'mime',
        ]),
        // リソース is a resource, not a source, so this term only matches an unbounded run.
        '(?:[\\p{L}\\p{N}]*[^リ])?ソース[\\p{L}\\p{N}]*',
    ],
    // Chinese names a channel, never a target, and uses the same compound-aware guard.
    zh: [
        ...cjkTerms([
            '个人资料',
            '目标',
            '目的地',
            '终结点',
            '负载',
            '契约',
            '合同',
            '修订',
            '变基',
            '快照',
            '运行时',
            '工作线程',
            '认领',
            '字素',
            '加权字符',
            '模式定义',
            '绑定',
            '能力',
            '歧义',
            '不确定',
            '结果对象',
            '来源',
            '实例',
            '提供方应用',
            'OAuth应用',
            'OAuth 应用',
            '覆盖',
            '手动投递',
            'json',
            'mime',
        ]),
    ],
    // Korean names a channel, never a target. Particles attach to the noun, so the same
    // letter-run guard catches 프로필을 and 채널과 alike.
    ko: [
        ...cjkSuffixTerms([
            '프로필',
            '대상',
            '목적지',
            '페이로드',
            '계약',
            '리비전',
            '리베이스',
            '프로모트',
            '스냅샷',
            '런타임',
            '워커',
            '클레임',
            '자소',
            '가중치 문자',
            '스키마',
            '바인딩',
            '역량',
            '모호',
            '불확실',
            '소스',
            '인스턴스',
            '공급자 앱',
            'OAuth 앱',
            '재정의',
            'json',
            'mime',
        ]),
    ],
    id: [
        'profil\\w*',
        'target\\w*',
        'destinas\\w*',
        'tujuan\\s+akhir',
        'payloads?',
        'kontrak\\w*',
        'revis\\w*',
        'rebas(?:e|ed|es|ing)',
        'promosi\\w*',
        'promosikan',
        'snapshots?',
        'runtimes?',
        'worker\\w*',
        'rekonsiliasi\\w*',
        'klaim\\w*',
        'grafem\\w*',
        'karakter\\s+berbobot',
        'json',
        'skema',
        'binding\\w*',
        'kapabilitas\\w*',
        'ambigu\\w*',
        'tidak\\s+pasti',
        'sumber\\w*',
        'instance\\w*',
        'aplikasi\\s+penyedia',
        'aplikasi\\s+oauth',
        'oauth\\s+aplikasi',
        'mime',
        'komposisi\\w*',
        'overrides?',
    ],
    // Russian names a channel, never a target, and keeps jargon out of the UI.
    ru: [
        'пейлоад[\\p{L}\\p{N}]*',
        'контракт[\\p{L}\\p{N}]*',
        'ревизи[\\p{L}\\p{N}]*',
        'ребейз[\\p{L}\\p{N}]*',
        'промоут[\\p{L}\\p{N}]*',
        'снапшот[\\p{L}\\p{N}]*',
        'рантайм[\\p{L}\\p{N}]*',
        'воркер[\\p{L}\\p{N}]*',
        'графем[\\p{L}\\p{N}]*',
        'биндинг[\\p{L}\\p{N}]*',
        'капабилит[\\p{L}\\p{N}]*',
        'неоднозначн[\\p{L}\\p{N}]*',
        'инстанс[\\p{L}\\p{N}]*',
        'таргет[\\p{L}\\p{N}]*',
        'оверрайд[\\p{L}\\p{N}]*',
        'json',
        'mime',
    ],
    // Turkish keeps "hedef kitle" (audience) readable while banning delivery jargon.
    tr: [
        'payload[\\p{L}\\p{N}]*',
        'revizyon[\\p{L}\\p{N}]*',
        'snapshot[\\p{L}\\p{N}]*',
        'runtime[\\p{L}\\p{N}]*',
        'worker[\\p{L}\\p{N}]*',
        'yetkinlik[\\p{L}\\p{N}]*',
        'geçersiz\\s+kılma',
        'şema[\\p{L}\\p{N}]*',
        'json',
        'mime',
    ],
    // Vietnamese names a channel ("kênh") and never a delivery target.
    vi: [
        'payload',
        'snapshot',
        'runtime',
        'worker',
        'ràng\\s+buộc',
        'mơ\\s+hồ',
        'lược\\s+đồ',
        'ghi\\s+đè',
        'điểm\\s+đến',
        'json',
        'mime',
    ],
    // Thai has no word separators, so only loan words and units are matched.
    th: ['เพย์โหลด', 'สแนปช็อต', 'รันไทม์', 'เวิร์กเกอร์', 'ไบนดิง', 'โอเวอร์ไรด์', 'เจสัน'],
    // Hindi names a channel ("चैनल") and keeps delivery jargon in English only where it is a product term.
    hi: [
        'पेलोड',
        'स्नैपशॉट',
        'रनटाइम',
        'वर्कर',
        'बाइंडिंग',
        'क्षमता',
        'अस्पष्ट',
        'स्कीमा',
        'ओवरराइड',
        'json',
        'mime',
    ],
    // European Portuguese shares the schema vocabulary that pt bans. Forms that are ordinary
    // words in Portuguese (revisão as review, origem as origin) stay allowed; only the
    // engineering sense is banned.
    'pt-pt': [
        'perf(?:il|is)',
        'alvos?',
        'destinos?',
        'payloads?',
        'cargas? úteis?',
        'contratos?',
        'revisão\\s+de\\s+canal',
        '^\\s*revisão\\s*$',
        'rebas(?:e|ar|ado|ada|ando)',
        'promover',
        'promoções?',
        'promoção',
        'promovido(?:s|a|as)?',
        'instantâne[oa]s?',
        'snapshots?',
        'runtimes?',
        'workers?',
        'reconcili(?:ar|ado|ada|ação)',
        'grafemas?',
        'json',
        'esquemas?',
        'bindings?',
        'capacidades?',
        'ambígu[oa]s?',
        'incert[oa]s?',
        'fontes?',
        'instâncias?',
        'aplicações? do provedor',
        'aplicações? oauth',
        'aplicação do provedor',
        'aplicação oauth',
        'mime',
        'workspaces?',
        'caracteres ponderados',
        'ponderad[oa]s?',
        'substituições?',
        'composições?',
        'composição',
    ],
    // Arabic already names a channel (قناة) and a draft (مسودة). These entries are the schema
    // senses only: words that are ordinary Arabic are left out, so مراجعة (review), ربط
    // (linking) and عامل (staff) keep working.
    ar: [
        'الملف الشخصي',
        'ملف شخصي',
        'أهداف',
        'هدف',
        'حمولة',
        'عقود',
        'لقطة',
        'بيئة التشغيل',
        'قدرات',
        'غامض',
        'في الانتظار',
        'تسليم يدوي',
        'حروف موزونة',
        'إعادة الأساس',
        'رقم المراجعة',
        'json',
        'mime',
    ],
    // Persian keeps اتصال (connection), منبع (source) and بازبینی (review) as ordinary words,
    // and در صف (in queue) plus ارتقا (upgrade) name real queue and release actions.
    fa: [
        'پروفایل',
        'هدف',
        'بار مفید',
        'قرارداد',
        'عکس فوری',
        'اسنپ‌شات',
        'زمان اجرا',
        'کارگر',
        'طرحواره',
        'بازنویسی',
        'تحویل دستی',
        'نویسه‌های وزنی',
        'json',
        'mime',
    ],
    // Urdu keeps لنک (link), منزل (destination) and معاہدہ (agreement) as everyday words.
    ur: [
        'پروفائل',
        'ہدف',
        'پے لوڈ',
        'نظرثانی',
        'اسنیپ شاٹ',
        'رن ٹائم',
        'ورکر',
        'اسکیما',
        'بائنڈنگ',
        'اوور رائیڈ',
        'دستی ترسیل',
        'وزنی حروف',
        'ری بیس',
        'json',
        'mime',
    ],
}
/* cspell:enable */

/**
 * Explicit allowlist (`key -> reason`) for message keys whose use of a banned
 * term is legitimate under ADR-103 §1. Every entry requires a non-empty reason.
 */
export const VOCABULARY_ALLOWLIST = new Map<string, string>([
    // The tab the owner named: what a project gives to read, never the shared text of a post.
    ...[
        'tab',
        'count',
        'heading_title',
        'description',
        'partial_project_message',
        'error_limit_message',
        'empty_message',
        'searching_label',
    ].map(key => [`source_${key}`, 'Sources of a project (ADR-119), not a post'] as const),
    ...[
        'list_sources',
        'add_source',
        'rename_source',
        'refresh_source',
        'remove_source',
        'restore_source',
        'set_source_ours',
    ].map(
        key =>
            [
                `assistant_action_${key}_label`,
                'Project source management actions (ADR-119), not a post',
            ] as const
    ),
    [
        'project_archive_export_description',
        'The archive includes the project source list (ADR-119)',
    ],
    ['project_archive_skipped_sources_message', 'Import skips project sources (ADR-119)'],
    [
        'project_archive_skipped_sources_private_message',
        'Import skips connected project sources (ADR-119)',
    ],
    ['help_source', 'Help page names the open source code repository, not a post'],
    ['account_profile', 'Account settings section legitimately names the user profile'],
    ['account_saved', 'Account settings confirmation legitimately refers to the user profile'],
    [
        'provider_apps_client_metadata_url_placeholder',
        'Example OAuth client metadata URL necessarily ends with .json',
    ],
    [
        'api_keys_action_manage_channels',
        'API-key capability label naming the API channel/profile permission',
    ],
    [
        'api_keys_action_administer_instance',
        'API-key capability label naming the API instance:admin permission',
    ],
    [
        'editor_field_devto_tag',
        'Refers to external DEV.to article tags rather than Studio internal tags',
    ],
    [
        'editor_field_devto_tags_duplicate',
        'Refers to external DEV.to article tags rather than Studio internal tags',
    ],
    [
        'search_aliases_account',
        'Hidden Cmd+K search keywords allowing users to find Account via familiar synonyms',
    ],
    [
        'search_aliases_provider_apps',
        'Hidden Cmd+K search keywords allowing users to find Platform setup via OAuth/provider terms',
    ],
    [
        'search_aliases_channels',
        'Hidden Cmd+K search keywords allowing users to find Channels via destination synonyms',
    ],
    [
        'search_aliases_workspace',
        'Hidden Cmd+K search keywords allowing DE users to find Workspace settings via "workspace"',
    ],
])

export function extractMessageStrings(value: unknown): string[] {
    if (typeof value === 'string') return [value]
    if (!Array.isArray(value)) return []

    const extracted: string[] = []
    for (const item of value) {
        if (
            item !== null &&
            typeof item === 'object' &&
            'match' in item &&
            item.match !== null &&
            typeof item.match === 'object'
        ) {
            for (const candidate of Object.values(item.match as Record<string, unknown>)) {
                if (typeof candidate === 'string') {
                    extracted.push(candidate)
                }
            }
        }
    }
    return extracted
}

export function stripPlaceholders(value: string): string {
    return value.replaceAll(/\{[^{}]+\}/g, ' ')
}

export function buildBannedTermRegex(locale: string): RegExp | null {
    const patterns = BANNED_PATTERNS_BY_LOCALE[locale]
    if (!patterns || patterns.length === 0) return null
    return new RegExp(`(?<![\\p{L}\\p{N}_])(?:${patterns.join('|')})(?![\\p{L}\\p{N}_])`, 'giu')
}

export function validateAllowlist(allowlist: ReadonlyMap<string, string>) {
    for (const [key, reason] of allowlist) {
        if (reason.trim().length === 0) {
            throw new Error(`Vocabulary allowlist entry "${key}" must include a non-empty reason`)
        }
    }
}

export function findVocabularyViolations(
    locale: string,
    catalog: MessageCatalog,
    allowlist: ReadonlyMap<string, string> = VOCABULARY_ALLOWLIST
): VocabularyViolation[] {
    validateAllowlist(allowlist)
    const regex = buildBannedTermRegex(locale)
    if (!regex) return []

    const violations: VocabularyViolation[] = []
    for (const [key, rawValue] of Object.entries(catalog)) {
        if (allowlist.has(key)) continue
        for (const text of extractMessageStrings(rawValue)) {
            const matches = stripPlaceholders(text).match(regex)
            if (matches && matches.length > 0) {
                violations.push({
                    locale,
                    key,
                    value: text,
                    matches: [...new Set(matches)],
                })
            }
        }
    }
    return violations
}

async function readCatalog(locale: string): Promise<MessageCatalog> {
    const path = resolve(messagesDirectory, `${locale}.json`)
    const value = await Bun.file(path).json()
    if (value === null || typeof value !== 'object' || Array.isArray(value)) {
        throw new Error(`Localization catalog must be a JSON object: ${path}`)
    }
    return value as MessageCatalog
}

async function main() {
    const settings = (await Bun.file(settingsPath).json()) as InlangSettings
    const allViolations: VocabularyViolation[] = []

    console.log(`i18n vocabulary (ADR-103 §1, base locale: ${settings.baseLocale})`)
    for (const locale of settings.locales) {
        const catalog = await readCatalog(locale)
        const violations = findVocabularyViolations(locale, catalog)
        allViolations.push(...violations)
        console.log(`- ${locale}: ${violations.length} violation(s)`)
        for (const violation of violations) {
            console.log(
                `  ${violation.key}: ${JSON.stringify(violation.value)} ` +
                    `[banned: ${violation.matches.join(', ')}]`
            )
        }
    }

    if (allViolations.length > 0) {
        throw new Error(
            `Studio catalogs contain ${allViolations.length} banned vocabulary occurrence(s) under ADR-103 §1`
        )
    }

    console.log(`i18n vocabulary passed (allowlist: ${VOCABULARY_ALLOWLIST.size} keys)`)
}

if (import.meta.main) {
    await main()
}
