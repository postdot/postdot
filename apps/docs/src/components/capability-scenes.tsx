// cspell:words playhead
import { CloudIcon } from '@solar-icons/react/linear/cloud'
import { CodeIcon } from '@solar-icons/react/linear/code'
import { GalleryIcon } from '@solar-icons/react/linear/gallery'
import { PlayIcon } from '@solar-icons/react/linear/play'
import { UsersGroupRoundedIcon } from '@solar-icons/react/linear/users-group-rounded'
import { useEffect, useRef, useState, type CSSProperties, type PointerEvent } from 'react'
import Bluesky from '~icons/logos/bluesky'
import LinkedIn from '~icons/logos/linkedin-icon'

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

export function MediaScene() {
    const [ref, state, hover] = useSceneState()
    return (
        <div
            ref={ref}
            className="capability-file-scene capability-scene capability-scene-media"
            data-state={state}
            role="img"
            aria-label="Image and video files in a shared media library. A crop frame produces a separate smaller preview; originals use local or S3-compatible storage."
            {...hover}>
            <div className="capability-media-stack" aria-hidden="true">
                <div className="capability-media-video">
                    <span className="capability-media-type">VIDEO</span>
                    <div className="capability-video-preview">
                        <PlayIcon size={40} strokeWidth={1} />
                    </div>
                    <div className="capability-video-frames">
                        <i />
                        <i />
                        <i />
                        <i />
                        <i />
                        <span className="media-video-playhead" />
                    </div>
                </div>
                <div className="capability-media-image">
                    <span className="capability-media-type">IMAGE</span>
                    <div className="capability-media-frame">
                        <GalleryIcon size={68} strokeWidth={1} />
                        <span className="media-crop-frame">
                            <i />
                            <i />
                            <i />
                            <i />
                        </span>
                    </div>
                    <span className="capability-media-caption">Original</span>
                </div>
                <div className="capability-media-preview">
                    <GalleryIcon size={26} strokeWidth={1} />
                    <span>Preview</span>
                </div>
            </div>
            <span className="capability-storage" aria-hidden="true">
                <CloudIcon size={16} />
                Local or S3-compatible
            </span>
        </div>
    )
}

const channelModules = [
    { name: 'LinkedIn', mark: <LinkedIn />, kind: 'native' },
    { name: 'Bluesky', mark: <Bluesky />, kind: 'native' },
    { name: 'Custom', mark: <CodeIcon size={34} strokeWidth={1.25} />, kind: 'custom' },
]

export function ChannelsScene() {
    const [ref, state, hover] = useSceneState()
    return (
        <div
            ref={ref}
            className="capability-channel-pair capability-scene capability-scene-channels"
            data-state={state}
            role="img"
            aria-label="LinkedIn, Bluesky and a custom HTTP module fit side by side in the same channel system."
            {...hover}>
            <div className="channel-module-rack" aria-hidden="true">
                <div className="channel-module-support">
                    <i />
                    <i />
                    <i />
                </div>
                {channelModules.map((channel, index) => (
                    <div
                        key={channel.name}
                        className={`channel-module channel-module-${channel.kind}`}
                        style={{ '--i': index } as CSSProperties}>
                        <div className="channel-module-face">{channel.mark}</div>
                        <span className="channel-module-foot">
                            <i />
                            <i />
                            <i />
                        </span>
                    </div>
                ))}
                <span className="channel-module-label channel-module-label-native">Built-in</span>
                <span className="channel-module-label channel-module-label-custom">Custom</span>
            </div>
        </div>
    )
}
