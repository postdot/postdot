import type { SiteCopy } from '@/lib/site-copy/types'

import { MediaScene, ProjectsScene } from './capability-scenes'
import { ChannelsCard, ExpressionCard, LanguagesCard } from './public-details'
import { PublicEntrance } from './public-entrance'

import './public-capabilities.css'

export function PublicCapabilities({ copy }: { copy: SiteCopy['capabilities'] }) {
    return (
        <section className="home-capabilities" aria-labelledby="capabilities-title">
            <PublicEntrance kind="copy" className="capabilities-heading">
                <h2 id="capabilities-title">{copy.heading}</h2>
                <p>{copy.intro}</p>
            </PublicEntrance>
            <div className="capabilities-grid">
                <article className="capability-projects">
                    <div className="capability-copy">
                        <h3>
                            {copy.projects.titleFirst}
                            <br />
                            {copy.projects.titleSecond}
                        </h3>
                        <p>{copy.projects.text}</p>
                    </div>
                    <ProjectsScene />
                </article>
                <article className="capability-media">
                    <div className="capability-copy">
                        <h3>
                            {copy.media.titleFirst}
                            <br />
                            {copy.media.titleSecond}
                        </h3>
                        <p>{copy.media.text}</p>
                    </div>
                    <MediaScene />
                </article>
                <ExpressionCard copy={copy.expression} />
                <ChannelsCard copy={copy.channels} />
                <LanguagesCard copy={copy.languages} />
            </div>
        </section>
    )
}
