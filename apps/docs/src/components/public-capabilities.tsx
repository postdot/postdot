// cspell:words Cześć
import { GalleryIcon } from '@solar-icons/react/linear/gallery'
import { PaperclipIcon } from '@solar-icons/react/linear/paperclip'
import { SmileCircleIcon } from '@solar-icons/react/linear/smile-circle'
import { useEffect, useRef, useState } from 'react'

import { ChannelsScene, MediaScene, ProjectsScene } from './capability-scenes'
import { PublicEntrance } from './public-entrance'

import './public-capabilities.css'

export function PublicCapabilities() {
    const expressionRef = useRef<HTMLElement>(null)
    const [expressionOpen, setExpressionOpen] = useState(false)
    useEffect(() => {
        const node = expressionRef.current
        if (node === null) return
        const observer = new IntersectionObserver(
            entries => {
                if (entries.some(entry => entry.isIntersecting)) {
                    setExpressionOpen(true)
                    observer.disconnect()
                }
            },
            { threshold: 0.5 }
        )
        observer.observe(node)
        return () => observer.disconnect()
    }, [])
    return (
        <section className="home-capabilities" aria-labelledby="capabilities-title">
            <PublicEntrance kind="copy" className="capabilities-heading">
                <h2 id="capabilities-title">Room for every project.</h2>
                <p>Your content, media and collaborators, with a place for each.</p>
            </PublicEntrance>
            <div className="capabilities-grid">
                <article className="capability-projects">
                    <div className="capability-copy">
                        <h3>
                            Separate projects.
                            <br />
                            Bring people together.
                        </h3>
                        <p>
                            A workspace groups your people and projects. Each project keeps its own
                            posts, channels and media, with access you control.
                        </p>
                    </div>
                    <ProjectsScene />
                </article>
                <article className="capability-media">
                    <div className="capability-copy">
                        <h3>
                            Your media.
                            <br />
                            Ready for the next post.
                        </h3>
                        <p>
                            Keep images and videos in your library. Use local storage or connect
                            your S3-compatible bucket.
                        </p>
                    </div>
                    <MediaScene />
                </article>
                <article className="capability-detail capability-channels">
                    <h3>
                        Built-in channels.
                        <br />
                        Custom options, too.
                    </h3>
                    <ChannelsScene />
                    <p className="capability-small-caption">Connected, manual or custom.</p>
                </article>
                <article
                    ref={expressionRef}
                    className="capability-detail capability-expression"
                    data-open={expressionOpen ? 'true' : undefined}>
                    <h3>Make it yours.</h3>
                    <div className="capability-typesetting" aria-hidden="true">
                        <strong>Your words,</strong>
                        <em>
                            your way.
                            <span className="capability-word-underline" />
                        </em>
                        <div className="capability-writing-tools">
                            <SmileCircleIcon size={26} />
                            <PaperclipIcon size={25} />
                            <GalleryIcon size={25} />
                        </div>
                    </div>
                    <p className="capability-small-caption">
                        Text, emoji & media. Tools adapt to the network.
                    </p>
                </article>
                <article className="capability-detail capability-languages">
                    <div
                        className="capability-greetings"
                        aria-label="Hello, Bonjour, Hola, Hallo, Ciao, Olá, Hoi and Cześć">
                        <span lang="en">Hello.</span>
                        <span lang="fr">Bonjour.</span>
                        <span lang="es">Hola.</span>
                        <span lang="de">Hallo.</span>
                        <span lang="it">Ciao.</span>
                        <span lang="pt">Olá.</span>
                        <span lang="nl">Hoi.</span>
                        <span lang="pl">Cześć.</span>
                    </div>
                    <div
                        className="capability-flag-ribbon"
                        aria-label="Available in English, French, Spanish, German, Italian, Portuguese, Dutch and Polish">
                        {[
                            ['gb', 'English', true],
                            ['fr', 'French', true],
                            ['es', 'Spanish', true],
                            ['de', 'German', true],
                            ['it', 'Italian', true],
                        ].map(([code, name, current]) => (
                            <img
                                key={String(code)}
                                src={`/flags/${code}.svg`}
                                alt={String(name)}
                                width="28"
                                height="21"
                                loading="lazy"
                                data-future={!current || undefined}
                                title={`${name}${current ? ' — available' : ' — future language example'}`}
                            />
                        ))}
                    </div>
                    <h3 className="sr-only">A multilingual interface</h3>
                    <p className="capability-small-caption">
                        English, French, Spanish, German, Italian, Portuguese, Dutch and Polish.
                    </p>
                </article>
            </div>
        </section>
    )
}
