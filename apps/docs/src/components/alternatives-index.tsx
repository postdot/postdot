import { useAlternatives } from '@/lib/alternatives-copy'
import { type DocsLanguage, localizePath } from '@/lib/i18n'
import { usePublicCopy } from '@/lib/public-copy'

import { EditorialShell } from './editorial-page'
import { Link } from './site-link'

import './comparison.css'

export function AlternativesIndex({ locale = 'en' }: { locale?: DocsLanguage }) {
    const pub = usePublicCopy(locale)
    const copy = pub.alternativesIndex
    const heading = pub.editorial.sections.alternatives
    const { items } = useAlternatives(locale)
    return (
        <EditorialShell>
            <div className="alternatives-index">
                <header className="alternatives-heading">
                    <h1>{heading.indexTitle}</h1>
                    <p>{copy.intro}</p>
                </header>
                <div className="alternatives-catalog">
                    {items.map(item => (
                        <article key={item.slug}>
                            <div className="alternative-name">
                                <h2>
                                    <Link href={localizePath(`/alternatives/${item.slug}`, locale)}>
                                        {copy.vsTitle(item.name)}
                                    </Link>
                                </h2>
                            </div>
                            <div>
                                <h3>{item.angle}</h3>
                                <p>{item.summary}</p>
                                <Link
                                    className="editorial-read"
                                    href={localizePath(`/alternatives/${item.slug}`, locale)}>
                                    {copy.compareCta(item.name)}
                                </Link>
                            </div>
                        </article>
                    ))}
                </div>
                <section className="alternatives-method" aria-labelledby="comparison-approach">
                    <h2 id="comparison-approach">{copy.methodHeading}</h2>
                    <p>{copy.methodFirst}</p>
                    <p>{copy.methodSecond}</p>
                    <p>
                        {copy.methodTryBefore}
                        <Link href={localizePath('/docs/first-publication', locale)}>
                            {copy.methodGuideLink}
                        </Link>
                        {copy.methodTryMiddle}
                        <Link href={localizePath('/features', locale)}>
                            {copy.methodFeaturesLink}
                        </Link>
                        {copy.methodTryAfter}
                    </p>
                </section>
            </div>
        </EditorialShell>
    )
}
