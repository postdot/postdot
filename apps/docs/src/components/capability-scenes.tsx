// cspell:words playhead
import { CheckIcon } from '@solar-icons/react/linear/check'
import { GalleryIcon } from '@solar-icons/react/linear/gallery'
import { PlayIcon } from '@solar-icons/react/linear/play'
import { UsersGroupRoundedIcon } from '@solar-icons/react/linear/users-group-rounded'
import { useEffect, useRef, useState, type CSSProperties, type PointerEvent } from 'react'
import Bluesky from '~icons/logos/bluesky'
import LinkedIn from '~icons/logos/linkedin-icon'

import { Photo } from './photo'

import './capability-scenes.css'

const projects = [
    { name: 'Your brand', members: ['A', 'M'] },
    { name: 'Client work', members: ['A', 'M', 'K'] },
    { name: 'Side project', members: ['K'] },
]

type SceneState = 'rest' | 'open' | 'active'

/**
 * rest before the scene is half visible, open once it is, active while hovered.
 * The state drives the CSS transforms in capability-scenes.css; reduced motion
 * pins every state to its reduced value there.
 */
function useSceneState() {
    const ref = useRef<HTMLDivElement>(null)
    const [state, setState] = useState<SceneState>('rest')
    useEffect(() => {
        const node = ref.current
        if (node === null) return
        const observer = new IntersectionObserver(
            entries => {
                if (entries.some(entry => entry.isIntersecting)) {
                    setState(current => (current === 'rest' ? 'open' : current))
                    observer.disconnect()
                }
            },
            { threshold: 0.5 }
        )
        observer.observe(node)
        return () => observer.disconnect()
    }, [])
    function onPointerEnter(_event: PointerEvent<HTMLDivElement>) {
        setState(current => (current === 'open' ? 'active' : current))
    }
    function onPointerLeave(_event: PointerEvent<HTMLDivElement>) {
        setState(current => (current === 'active' ? 'open' : current))
    }
    return [ref, state, { onPointerEnter, onPointerLeave }] as const
}

export function ProjectsScene() {
    const [ref, state, hover] = useSceneState()
    return (
        <div
            ref={ref}
            className="capability-workspace capability-scene capability-scene-projects"
            data-state={state}
            role="img"
            aria-label="A workspace with three separate project folders. Posts, channels and media unfold as separate sheets, with illustrative members on each folder."
            {...hover}>
            <div className="capability-workspace-label" aria-hidden="true">
                <UsersGroupRoundedIcon size={18} />
                <span>Your workspace</span>
                <span className="capability-people">
                    <span className="capability-avatars">
                        {['A', 'M', 'K'].map(name => (
                            <i key={name}>{name}</i>
                        ))}
                    </span>
                    <span className="capability-people-caption">People &amp; permissions</span>
                </span>
            </div>
            <div className="capability-folders" aria-hidden="true">
                {projects.map((project, index) => (
                    <div
                        key={project.name}
                        className={`capability-folder capability-folder-${index}`}
                        style={{ '--i': index } as CSSProperties}>
                        {['Posts', 'Channels', 'Media'].map((kind, sheet) => (
                            <div
                                key={kind}
                                className={`project-content-sheet project-content-sheet-${sheet}`}
                                style={
                                    {
                                        '--sheet': sheet,
                                        '--d': `${index * 0.06 + sheet * 0.05}s`,
                                    } as CSSProperties
                                }>
                                <span className="project-sheet-heading">
                                    <span>{kind}</span>
                                    {sheet === 0 ? (
                                        <span className="project-sheet-writing">
                                            <i />
                                            <i />
                                        </span>
                                    ) : sheet === 1 ? (
                                        <span className="project-sheet-channels">
                                            <LinkedIn />
                                            <Bluesky />
                                        </span>
                                    ) : (
                                        <GalleryIcon size={13} strokeWidth={1.25} />
                                    )}
                                </span>
                            </div>
                        ))}
                        <div className="capability-folder-cover">
                            <span>{project.name}</span>
                            <span className="capability-avatars capability-avatars-small">
                                {project.members.map(name => (
                                    <i key={name}>{name}</i>
                                ))}
                            </span>
                        </div>
                    </div>
                ))}
            </div>
        </div>
    )
}

/** A shared library: pictures and a video of one story, one of them picked for the next post. */
export function MediaScene() {
    const [ref, state, hover] = useSceneState()
    return (
        <div
            ref={ref}
            className="library-scene"
            data-state={state}
            role="img"
            aria-label="Images and a video in a shared media library, one of them selected for the next post. Files use local or S3-compatible storage."
            {...hover}>
            <div className="library-wall" aria-hidden="true" dir="ltr">
                <span className="library-picked">
                    <Photo name="low-tide" />
                    <i>
                        <CheckIcon size={14} strokeWidth={2.4} />
                    </i>
                </span>
                <span>
                    <Photo name="heron" />
                </span>
                <span className="library-video">
                    <Photo name="wake" />
                    <PlayIcon size={22} />
                    <small>0:42</small>
                </span>
                <span>
                    <Photo name="boats" />
                </span>
                <span>
                    <Photo name="sandpipers" />
                </span>
                <span>
                    <Photo name="marsh" />
                </span>
            </div>
        </div>
    )
}
