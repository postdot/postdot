import type { PersonalNotificationEventKind } from '@postdot/core'

import { catalogAr } from './catalogs/ar'
import { catalogDe } from './catalogs/de'
import { catalogEn } from './catalogs/en'
import { catalogEs } from './catalogs/es'
import { catalogFa } from './catalogs/fa'
import { catalogFr } from './catalogs/fr'
import { catalogHi } from './catalogs/hi'
import { catalogId } from './catalogs/id'
import { catalogIt } from './catalogs/it'
import { catalogJa } from './catalogs/ja'
import { catalogKo } from './catalogs/ko'
import { catalogNl } from './catalogs/nl'
import { catalogPl } from './catalogs/pl'
import { catalogPt } from './catalogs/pt'
import { catalogPortugalPortuguese } from './catalogs/ptPt'
import { catalogRu } from './catalogs/ru'
import { catalogTh } from './catalogs/th'
import { catalogTr } from './catalogs/tr'
import { catalogUr } from './catalogs/ur'
import { catalogVi } from './catalogs/vi'
import { catalogZh } from './catalogs/zh'

export interface KindText {
    readonly title: string
    readonly body: string
    readonly genericBody: string
}

export interface LocaleText {
    readonly approval_waiting: KindText
    readonly publication_failed: KindText
    readonly manual_due: KindText
    readonly test: { readonly title: string; readonly body: string }
}

const catalog: Readonly<Record<string, LocaleText>> = {
    en: catalogEn,
    de: catalogDe,
    fr: catalogFr,
    es: catalogEs,
    it: catalogIt,
    pt: catalogPt,
    'pt-pt': catalogPortugalPortuguese,
    nl: catalogNl,
    pl: catalogPl,
    ru: catalogRu,
    tr: catalogTr,
    ja: catalogJa,
    zh: catalogZh,
    ko: catalogKo,
    id: catalogId,
    vi: catalogVi,
    th: catalogTh,
    hi: catalogHi,
    ar: catalogAr,
    fa: catalogFa,
    ur: catalogUr,
}

/** Every projected event kind; the weekly digest is scheduled, so it has its own words. */
export type ProjectedNotificationKind = Exclude<PersonalNotificationEventKind, 'weekly_digest'>

export function personalNotificationText(input: {
    readonly locale: string | null
    readonly kind: ProjectedNotificationKind
    readonly postTitle: string | null
    readonly channelName: string | null
}): { readonly title: string; readonly body: string } {
    const text = catalog[input.locale ?? 'en'] ?? catalog.en!
    const kind = text[input.kind]
    const body =
        input.postTitle !== null && input.channelName !== null
            ? kind.body.replace('{post}', input.postTitle).replace('{channel}', input.channelName)
            : kind.genericBody
    return { title: kind.title, body }
}

export function personalNotificationTestText(locale: string | null): {
    readonly title: string
    readonly body: string
} {
    return (catalog[locale ?? 'en'] ?? catalog.en!).test
}
