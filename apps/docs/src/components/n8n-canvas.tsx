import { CheckIcon } from '@solar-icons/react/linear/check'
import { useEffect, useRef, useState } from 'react'
import OpenAI from '~icons/logos/openai-icon'
import Rss from '~icons/ph/rss'

import { PostdotLogo } from './brand'

import './n8n-canvas.css'

/** An n8n workflow as its editor draws it, running from left to right when it comes into view. */
export function N8nCanvas() {
    const ref = useRef<HTMLDivElement>(null)
    const [running, setRunning] = useState(false)
    useEffect(() => {
        const node = ref.current
        if (node === null) return
        const observer = new IntersectionObserver(
            ([entry]) => setRunning(entry?.isIntersecting ?? false),
            { threshold: 0.6 }
        )
        observer.observe(node)
        return () => observer.disconnect()
    }, [])
    return (
        <div ref={ref} className="n8n-canvas" data-running={running} aria-hidden="true" dir="ltr">
            <div className="n8n-node n8n-trigger">
                <span>
                    <Rss width={34} height={34} />
                </span>
                <b>RSS Feed Trigger</b>
            </div>
            <div className="n8n-node n8n-model">
                <span>
                    <OpenAI width={34} height={34} />
                </span>
                <b>Write a post</b>
            </div>
            <div className="n8n-node n8n-postdot">
                <span>
                    <PostdotLogo />
                </span>
                <b>Postdot</b>
                <small>create: draft</small>
            </div>
            <svg viewBox="0 0 320 250" preserveAspectRatio="none">
                <path d="M96 48 H224" />
                <path d="M306 48 C360 48 330 134 240 134 H90 C-10 134 -10 202 62 202 H100" />
            </svg>
            {[0, 1, 2].map(index => (
                <i key={index} className={`n8n-done n8n-done-${index}`}>
                    <CheckIcon size={13} strokeWidth={2.4} />
                </i>
            ))}
        </div>
    )
}
