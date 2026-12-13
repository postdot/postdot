import { type DocsLanguage, localizePath } from '@/lib/i18n'
import { legal } from '@/lib/legal'
import { usePublicCopy } from '@/lib/public-copy'

import { LegalPage } from './legal-page'
import { PrivacySettingsButton } from './privacy-settings-button'
import { Link } from './site-link'

export function LegalContent({ locale = 'en' }: { locale?: DocsLanguage }) {
    const copy = usePublicCopy(locale).legal
    return (
        <LegalPage title={copy.title} updated={copy.updated} locale={locale}>
            <h2>{copy.publisherHeading}</h2>
            <p>
                {copy.publisherBefore}
                {legal.publisher}
                {copy.publisherAfter}
                <a href={`mailto:${legal.contactEmail}`}>{legal.contactEmail}</a>.
            </p>

            <h2>{copy.hostingHeading}</h2>
            <p>{legal.host}.</p>

            <h2>{copy.softwareHeading}</h2>
            <p>
                {copy.softwareBefore}
                <a href="https://github.com/postdot/postdot">github.com/postdot/postdot</a>
                {copy.softwareAfter}
            </p>

            <h2>{copy.personalHeading}</h2>
            <p>
                {copy.personalBefore}
                <Link href={localizePath('/privacy', locale)}>{copy.personalLink}</Link>
                {copy.personalAfter}
            </p>
        </LegalPage>
    )
}

export function PrivacyContent({ locale = 'en' }: { locale?: DocsLanguage }) {
    const copy = usePublicCopy(locale).privacy
    const docsLink = (slug: string) => localizePath(`/docs/${slug}`, locale)
    return (
        <LegalPage title={copy.title} updated={copy.updated} locale={locale}>
            <p>{copy.introFirst}</p>

            <p>
                {copy.introBefore}
                <Link href={docsLink('application-privacy')}>{copy.introLinkFirst}</Link>
                {copy.introMiddle}
                <Link href={docsLink('delete-application-data')}>{copy.introLinkSecond}</Link>
                {copy.introAfter}
            </p>

            <h2>{copy.responsibleHeading}</h2>
            <p>
                {legal.publisher}
                {copy.responsibleAfter}
                <a href={`mailto:${legal.contactEmail}`}>{legal.contactEmail}</a>.
            </p>

            <h2>{copy.audienceHeading}</h2>
            <p>
                {copy.audienceBefore}
                {legal.analyticsHost}
                {copy.audienceAfter}
            </p>

            {import.meta.env.VITE_SENTRY_DSN ? (
                <>
                    <h2>{copy.errorHeading}</h2>
                    <p>
                        {copy.errorBefore}
                        <Link href={docsLink('error-reporting')}>{copy.errorLink}</Link>
                        {copy.errorAfter}
                    </p>
                </>
            ) : null}

            <h2>{copy.replayHeading}</h2>
            <p>{copy.replayFirst}</p>
            <p>
                {copy.replayBefore}
                <code>postdot-consent</code>
                {copy.replayAfter}
            </p>
            <p>
                <PrivacySettingsButton />
            </p>

            <h2>{copy.feedbackHeading}</h2>
            <p>{copy.feedbackBody}</p>

            <h2>{copy.hostingHeading}</h2>
            <p>
                {copy.hostingBefore}
                {legal.host}
                {copy.hostingAfter}
            </p>

            <h2>{copy.rightsHeading}</h2>
            <p>{copy.rightsBody}</p>
        </LegalPage>
    )
}
