import { Accordion as FAQItem, Accordions as FAQ } from 'fumadocs-ui/components/accordion'

import type { DocsLanguage } from '@/lib/i18n'
import { localizePath } from '@/lib/i18n'
import type { SiteCopy } from '@/lib/site-copy/types'

import { PublicCapabilities } from './public-capabilities'
import { PublicEntrance } from './public-entrance'
import { Link } from './site-link'
import { UsageGallery } from './usage-study'

export function PublicStory({ copy, locale }: { copy: SiteCopy; locale: DocsLanguage }) {
    return (
        <div className="home-product-story">
            <UsageGallery embedded copy={copy.usage} locale={locale} />
            <PublicCapabilities copy={copy.capabilities} />
            <section
                id="questions"
                className="home-chapter home-questions"
                aria-labelledby="questions-title">
                <PublicEntrance kind="copy" className="home-questions-intro">
                    <h2 id="questions-title">{copy.faq.heading}</h2>
                </PublicEntrance>
                <FAQ className="home-faq" multiple>
                    {copy.faq.items.map((question, index) => (
                        <FAQItem
                            key={question.question}
                            title={question.question}
                            value={String(index)}
                            className="home-faq-item">
                            {question.answer}
                        </FAQItem>
                    ))}
                </FAQ>
            </section>
            <section className="home-closing home-chapter" aria-labelledby="closing-title">
                <h2 id="closing-title">{copy.closing.heading}</h2>
                <p>{copy.closing.text}</p>
                <div className="home-actions">
                    <Link href={localizePath('/docs/installation', locale)} className="home-action">
                        {copy.hero.primaryCta}
                    </Link>
                    <Link
                        href={localizePath('/docs', locale)}
                        className="home-action home-action-secondary">
                        {copy.hero.secondaryCta}
                    </Link>
                </div>
            </section>
        </div>
    )
}
