import { libraryMethodKeys, type LibraryMethodKey } from '@postdot/core'

import ar from './library/ar.json' with { type: 'json' }
import de from './library/de.json' with { type: 'json' }
import en from './library/en.json' with { type: 'json' }
import es from './library/es.json' with { type: 'json' }
import fa from './library/fa.json' with { type: 'json' }
import fr from './library/fr.json' with { type: 'json' }
import hi from './library/hi.json' with { type: 'json' }
import id from './library/id.json' with { type: 'json' }
import it from './library/it.json' with { type: 'json' }
import ja from './library/ja.json' with { type: 'json' }
import ko from './library/ko.json' with { type: 'json' }
import nl from './library/nl.json' with { type: 'json' }
import pl from './library/pl.json' with { type: 'json' }
import pt_pt from './library/pt-pt.json' with { type: 'json' }
import pt from './library/pt.json' with { type: 'json' }
import ru from './library/ru.json' with { type: 'json' }
import th from './library/th.json' with { type: 'json' }
import tr from './library/tr.json' with { type: 'json' }
import ur from './library/ur.json' with { type: 'json' }
import vi from './library/vi.json' with { type: 'json' }
import zh from './library/zh.json' with { type: 'json' }

/**
 * The methods Postdot comes with. A model reads them in English; a person reads them in their own
 * language, from the file of that language. How one is written: it never asks for an information,
 * says what to do with what there is, names the wordings to avoid, and fits in six lines.
 */

export interface LibrarySheet {
    readonly name: string
    readonly example: string
    readonly lines: string[]
}
type Library = Readonly<Record<LibraryMethodKey, LibrarySheet>>

/** When each one serves, for the model alone. */
export const libraryServes: Readonly<Record<LibraryMethodKey, string>> = {
    developers: 'the readers are developers: a library, a tool, an API, open source',
    neighborhood_shop:
        'the project is a shop, a workshop, a restaurant or a craft that people visit nearby',
    new_version: 'a new version of a product comes out, or is about to',
    when_it_breaks:
        'the project has to own up in public: its own product, service or opening is down, late or wrong, or was and works again. Not a trouble of its customers',
    in_public: 'something is being made and is not finished: steps, trials, failures',
    plain_spoken: 'they have an opinion to defend, or want to say bluntly what others soften',
}

const libraries: Readonly<Record<string, Library>> = {
    ar,
    de,
    en,
    es,
    fa,
    fr,
    hi,
    id,
    it,
    ja,
    ko,
    nl,
    pl,
    pt,
    'pt-pt': pt_pt,
    ru,
    th,
    tr,
    ur,
    vi,
    zh,
}

/** The library in a language of Postdot; in English for any other. */
export function libraryIn(language: string | null | undefined): Library {
    const wanted = (language ?? 'en').toLowerCase()
    return libraries[wanted] ?? libraries[wanted.split('-')[0]!] ?? en
}

/** Its name in every language: a model names it the way the person reads it. */
export const libraryNames = (key: LibraryMethodKey): readonly string[] =>
    Object.values(libraries).map(library => library[key].name)

/** What a model reads of one of ours. */
export const librarySheet = (key: LibraryMethodKey): LibrarySheet => en[key]

export const isLibraryMethod = (value: unknown): value is LibraryMethodKey =>
    libraryMethodKeys.includes(value as LibraryMethodKey)
