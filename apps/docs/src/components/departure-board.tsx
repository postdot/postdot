import { useEffect, useRef } from 'react'

import './departure-board.css'

const alphabet = ' ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789:'
const columns = 15
const destinations = [
    'BLUESKY',
    'LINKEDIN',
    'MASTODON',
    'INSTAGRAM',
    'THREADS',
    'YOUTUBE',
    'TELEGRAM',
    'REDDIT',
    'PINTEREST',
    'TIKTOK',
    'NOSTR',
    'GHOST',
    'WORDPRESS',
    'DISCORD',
    'PIXELFED',
] as const
const rows = 5

/** The line at `position` of an endless timetable: a time, then where the post goes. */
function departure(position: number) {
    const minutes = (9 * 60 + position * 25) % (24 * 60)
    const time = `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`
    return `${time} ${destinations[position % destinations.length]}`.padEnd(columns)
}

/** One letter of the board. It turns through the alphabet to reach the next one, as the real ones do. */
class Flap {
    private index: number
    private target: number
    private readonly halves: readonly HTMLElement[]

    constructor(private readonly node: HTMLElement) {
        this.halves = [...node.querySelectorAll<HTMLElement>('b')]
        this.index = this.target = Math.max(0, alphabet.indexOf(node.dataset.letter ?? ' '))
    }

    show(letter: string, turns: number) {
        const next = Math.max(0, alphabet.indexOf(letter))
        if (next === this.target && turns === 0) return
        this.target = next
        const steps = 3 + turns
        this.index = (next - steps + alphabet.length) % alphabet.length
    }

    /** Turns once if the letter is not there yet; tells whether it moved. */
    turn() {
        if (this.index === this.target) return false
        const before = alphabet[this.index]!
        this.index = (this.index + 1) % alphabet.length
        const after = alphabet[this.index]!
        // Top half and falling back show the new letter; the falling front and the bottom, the old one.
        const letters = [after, before, before, after]
        this.halves.forEach((half, position) => {
            half.textContent = letters[position]!
        })
        this.node.classList.remove('is-turning')
        void this.node.offsetWidth
        this.node.classList.add('is-turning')
        return true
    }
}

/**
 * A split-flap departure board: the next posts, where they go and when. Every few seconds the first
 * one leaves and the others move up. Decorative, and still for a person who asked for less motion.
 */
export function DepartureBoard() {
    const board = useRef<HTMLDivElement>(null)
    useEffect(() => {
        const host = board.current
        if (host === null || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
        const lines = [...host.children].map(line =>
            [...line.querySelectorAll<HTMLElement>('.flap')].map(node => new Flap(node))
        )
        let position = 0
        let timer: ReturnType<typeof setInterval> | undefined
        let ticks = 0
        const tick = () => {
            ticks += 1
            for (const line of lines) for (const flap of line) flap.turn()
            if (ticks % 62 === 0) {
                position += 1
                lines.forEach((line, row) => {
                    const text = departure(position + row)
                    line.forEach((flap, column) =>
                        flap.show(text[column]!, Math.floor(Math.random() * 5) + row)
                    )
                })
            }
        }
        const observer = new IntersectionObserver(([entry]) => {
            clearInterval(timer)
            if (entry?.isIntersecting) timer = setInterval(tick, 70)
        })
        observer.observe(host)
        // A pointer passing over the board brushes its letters.
        const brush = (event: PointerEvent) => {
            const node = (event.target as Element).closest<HTMLElement>('.flap')
            if (node === null) return
            const row = [...host.children].indexOf(node.parentElement!)
            const column = [...node.parentElement!.querySelectorAll('.flap')].indexOf(node)
            lines[row]?.[column]?.show(departure(position + row)[column]!, 4)
        }
        host.addEventListener('pointerover', brush)
        return () => {
            clearInterval(timer)
            observer.disconnect()
            host.removeEventListener('pointerover', brush)
        }
    }, [])
    return (
        <div ref={board} className="departure-board" aria-hidden="true" dir="ltr">
            {Array.from({ length: rows }, (_, row) => (
                <div key={row}>
                    {[...departure(row)].map((letter, column) => (
                        <span key={column} className="flap" data-letter={letter}>
                            <b>{letter}</b>
                            <b>{letter}</b>
                            <b>{letter}</b>
                            <b>{letter}</b>
                        </span>
                    ))}
                </div>
            ))}
        </div>
    )
}
