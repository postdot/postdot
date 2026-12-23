import { CheckIcon } from '@solar-icons/react/linear/check'
import { CopyIcon } from '@solar-icons/react/linear/copy'
import { useEffect, useState } from 'react'

import { type DocsLanguage, localizePath } from '@/lib/i18n'
import type { SiteCopy } from '@/lib/site-copy/types'

import { Photo } from './photo'
import { Link } from './site-link'

import './public-closing.css'

/** Said in English on purpose: it is an instruction for an agent, and it works as it stands. */
const agentPrompt = 'Install Postdot on this server. Follow https://postdot.app/docs/installation'

/** The end of the page asks for one thing: a light of your own, kept by you or by your agent. */
export function PublicClosing({
    copy,
    locale,
}: {
    readonly copy: SiteCopy
    readonly locale: DocsLanguage
}) {
    const [copied, setCopied] = useState(false)
    useEffect(() => {
        if (!copied) return
        const timer = setTimeout(() => setCopied(false), 2_000)
        return () => clearTimeout(timer)
    }, [copied])
    return (
        <section className="closing" aria-labelledby="closing-title">
            <div className="closing-panel">
                <div className="closing-view" aria-hidden="true">
                    <Photo name="lighthouse" />
                    <i />
                </div>
                <div className="closing-copy">
                    <h2 id="closing-title">{copy.closing.heading}</h2>
                    <p>{copy.closing.text}</p>
                    <div className="closing-actions">
                        <Link
                            href={localizePath('/docs/installation', locale)}
                            className="closing-primary">
                            {copy.hero.primaryCta}
                        </Link>
                        <button
                            type="button"
                            title={agentPrompt}
                            onClick={() => {
                                void navigator.clipboard?.writeText(agentPrompt).then(
                                    () => setCopied(true),
                                    () => {}
                                )
                            }}>
                            {copied ? (
                                <CheckIcon size={18} aria-hidden="true" />
                            ) : (
                                <CopyIcon size={18} aria-hidden="true" />
                            )}
                            <span aria-live="polite">
                                {copied ? copy.closing.copied : copy.closing.agentLabel}
                            </span>
                        </button>
                    </div>
                </div>
            </div>
        </section>
    )
}
