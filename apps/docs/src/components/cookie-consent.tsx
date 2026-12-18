import { Button } from '@postdot/ui/components/button'
import { Sheet, SheetContent, SheetTitle } from '@postdot/ui/components/sheet'
import { Switch } from '@postdot/ui/components/switch'
import { AltArrowDownIcon } from '@solar-icons/react/linear/alt-arrow-down'
import { useEffect, useState } from 'react'

import {
    type Consent,
    type ConsentCategoryId,
    consentCategories,
    onConsentPromptRequest,
    useConsent,
    writeConsent,
} from '@/lib/consent'
import { type DocsLanguage, localizePath } from '@/lib/i18n'
import { usePublicCopy } from '@/lib/public-copy'

import { CookieIcon } from './cookie-icon'

import './cookie-consent.css'
import { Link } from './site-link'

type View = 'intro' | 'settings'

/**
 * Asks what may run on the site. The first view is one short line with two
 * equal answers, Allow and Decline; "Choose" opens one switch per category.
 * A floating button and the footer reopen the settings. Nothing optional runs
 * before an answer.
 */
export function CookieConsent({ locale }: { locale: DocsLanguage }) {
    const consent = useConsent()
    const [view, setView] = useState<View | null>(null)
    const copy = usePublicCopy(locale)
    const docs = (path: string) => localizePath(path, locale)

    useEffect(() => onConsentPromptRequest(() => setView('settings')), [])

    if (consent === undefined) return null

    // Without a stored choice the panel cannot be dismissed; once there is one,
    // Escape or a click outside closes it and keeps that choice.
    const open = consent === null || view !== null

    function apply(next: Consent) {
        const changed = (consent?.analytics ?? false) !== next.analytics
        writeConsent(next)
        setView(null)
        // A page runs either the audience script or the extra scripts, never both.
        if (changed) location.reload()
    }

    return (
        <Sheet
            open={open}
            modal={false}
            disablePointerDismissal={consent === null || view !== 'settings'}
            onOpenChange={next => {
                if (!next && consent !== null) setView(null)
            }}>
            <SheetContent
                side="bottom"
                overlay={false}
                showCloseButton={false}
                // Do not take focus from the page on arrival; do take it when the reader asks.
                initialFocus={consent !== null}
                className="consent">
                <ConsentPanel
                    view={view ?? 'intro'}
                    initial={consent ?? { analytics: false }}
                    copy={copy.consent}
                    docs={docs}
                    onView={setView}
                    onApply={apply}
                />
            </SheetContent>
        </Sheet>
    )
}

function ConsentPanel({
    view,
    initial,
    copy,
    docs,
    onView,
    onApply,
}: {
    view: View
    initial: Consent
    copy: ReturnType<typeof usePublicCopy>['consent']
    docs: (path: string) => string
    onView: (view: View) => void
    onApply: (consent: Consent) => void
}) {
    const [draft, setDraft] = useState(initial)
    const [expanded, setExpanded] = useState<string | null>(null)

    if (view === 'intro') {
        return (
            <div className="consent-intro">
                <SheetTitle className="consent-title">{copy.intro.title}</SheetTitle>
                <p>
                    {copy.intro.body} <Link href={docs('/privacy')}>{copy.intro.privacyLink}</Link>
                </p>
                <div className="consent-actions">
                    <Button className="consent-choice" onClick={() => onApply({ analytics: true })}>
                        {copy.intro.allow}
                    </Button>
                    <Button
                        className="consent-choice"
                        onClick={() => onApply({ analytics: false })}>
                        {copy.intro.decline}
                    </Button>
                    <button
                        type="button"
                        className="consent-more"
                        onClick={() => onView('settings')}>
                        {copy.intro.choose}
                    </button>
                </div>
            </div>
        )
    }

    return (
        <>
            <div className="consent-head">
                <span className="consent-icon">
                    <CookieIcon size={20} />
                </span>
                <div>
                    <SheetTitle className="consent-title">{copy.settings.title}</SheetTitle>
                    <p>
                        {copy.settings.body}{' '}
                        <Link href={docs('/privacy')}>{copy.settings.privacyLink}</Link>
                    </p>
                </div>
            </div>

            <ul className="consent-categories">
                {consentCategories.map(category => {
                    const text = copy.categories[category.id as ConsentCategoryId]
                    return (
                        <li key={category.id}>
                            <div className="consent-row">
                                <button
                                    type="button"
                                    className="consent-toggle"
                                    aria-expanded={expanded === category.id}
                                    aria-controls={`consent-${category.id}`}
                                    onClick={() =>
                                        setExpanded(expanded === category.id ? null : category.id)
                                    }>
                                    <span>{text.label}</span>
                                    <AltArrowDownIcon size={16} aria-hidden="true" />
                                </button>
                                <Switch
                                    aria-label={text.label}
                                    checked={category.required || draft.analytics}
                                    disabled={category.required}
                                    onCheckedChange={checked => setDraft({ analytics: checked })}
                                />
                            </div>
                            <div
                                id={`consent-${category.id}`}
                                className="consent-detail"
                                hidden={expanded !== category.id}>
                                <p>{text.description}</p>
                                <p>{text.details}</p>
                            </div>
                        </li>
                    )
                })}
            </ul>

            <div className="consent-actions">
                <Button className="consent-choice" onClick={() => onApply(draft)}>
                    {copy.settings.save}
                </Button>
            </div>
        </>
    )
}
