import { type getAlternative } from '@/lib/alternatives'
import { useAlternatives } from '@/lib/alternatives-copy'
import { type DocsLanguage, localizePath } from '@/lib/i18n'
import { usePublicCopy } from '@/lib/public-copy'

import { ThemedProductImage } from './product-image'
import { Link } from './site-link'

import './comparison.css'

type Alternative = NonNullable<ReturnType<typeof getAlternative>>

export function ComparisonOverview({
    item,
    locale = 'en',
}: {
    item: Alternative
    locale?: DocsLanguage
}) {
    const copy = usePublicCopy(locale).comparison
    return (
        <section className="comparison-fit" aria-labelledby="workflow-fit">
            <h2 id="workflow-fit">{copy.workflowFitHeading}</h2>
            <div className="comparison-fit-columns">
                <div>
                    <h3>{copy.choosePostdot}</h3>
                    <ul>
                        {item.postdotFit.map(text => (
                            <li key={text}>{text}</li>
                        ))}
                    </ul>
                </div>
                <div>
                    <h3>{copy.chooseFor(item.name)}</h3>
                    <ul>
                        {item.otherFit.map(text => (
                            <li key={text}>{text}</li>
                        ))}
                    </ul>
                </div>
            </div>
        </section>
    )
}

/** The next step right after the fit summary: see Studio and install it. */
export function ComparisonTry({ locale = 'en' }: { locale?: DocsLanguage }) {
    const copy = usePublicCopy(locale).comparison
    return (
        <section className="comparison-try" aria-labelledby="try-postdot">
            <div className="comparison-try-copy">
                <h2 id="try-postdot">{copy.tryHeading}</h2>
                <p>{copy.tryBody}</p>
                <div className="comparison-try-actions">
                    <Link href={localizePath('/docs/installation', locale)} className="home-action">
                        {copy.tryInstall}
                    </Link>
                    <Link
                        href={localizePath('/docs/providers/provider-capabilities', locale)}
                        className="home-action home-action-secondary">
                        {copy.tryNetworks}
                    </Link>
                </div>
            </div>
            <ThemedProductImage name="compose" alt={copy.tryAlt} />
        </section>
    )
}

export function ComparisonMatrix({
    item,
    locale = 'en',
}: {
    item: Alternative
    locale?: DocsLanguage
}) {
    const copy = usePublicCopy(locale).comparison
    const localized = useAlternatives(locale)
    const columns = ['Postdot', ...item.columns]
    return (
        <section className="comparison-capabilities" aria-labelledby="capability-comparison">
            <h2 id="capability-comparison">{copy.compareHeading}</h2>
            <p className="comparison-caption">{copy.caption}</p>
            <p className="comparison-scroll-hint">{copy.scrollHint}</p>
            <div
                className="comparison-scroll"
                role="region"
                aria-label={copy.matrixAria(item.name)}
                tabIndex={0}>
                <table className="comparison-matrix">
                    <caption className="sr-only">{copy.matrixCaption(item.name)}</caption>
                    <thead>
                        <tr>
                            <th scope="col">{copy.capability}</th>
                            {columns.map((column, index) => (
                                <th
                                    key={column}
                                    scope="col"
                                    className={index === 0 ? 'comparison-postdot' : undefined}>
                                    {column}
                                </th>
                            ))}
                        </tr>
                    </thead>
                    {localized.groups.map(group => (
                        <tbody key={group.title}>
                            <tr className="comparison-group">
                                <th colSpan={columns.length + 1} scope="rowgroup">
                                    {group.title}
                                </th>
                            </tr>
                            {group.keys.map(key => (
                                <tr key={key} data-comparison-key={key}>
                                    <th scope="row">{localized.dimensions[key]}</th>
                                    {[localized.postdot[key], ...item.values[key]].map(
                                        (cell, index) => (
                                            <td
                                                key={columns[index]}
                                                className={
                                                    index === 0 ? 'comparison-postdot' : undefined
                                                }>
                                                <p>{cell.text}</p>
                                                <Link
                                                    className="comparison-source"
                                                    href={localizePath(cell.source, locale)}
                                                    aria-label={copy.sourceAria(
                                                        columns[index] ?? '',
                                                        localized.dimensions[key]
                                                    )}>
                                                    {copy.source}
                                                </Link>
                                            </td>
                                        )
                                    )}
                                </tr>
                            ))}
                        </tbody>
                    ))}
                </table>
            </div>
            <p className="comparison-reading-note">{copy.readingNote}</p>
        </section>
    )
}
