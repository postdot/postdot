import { Accordion as FAQItem, Accordions as FAQ } from 'fumadocs-ui/components/accordion'

import type { DocsLanguage } from '@/lib/i18n'
import type { SiteCopy } from '@/lib/site-copy/types'

import { PublicCapabilities } from './public-capabilities'
import { PublicClosing } from './public-closing'
import { PublicEntrance } from './public-entrance'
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
            <PublicClosing copy={copy} locale={locale} />
        </div>
    )
}
