import {
    methodLineMax,
    methodLinesMax,
    methodLinesMin,
    methodNameMax,
    type MethodPortrait,
    type ProjectMethod,
    type ReadingKind,
} from '@postdot/core'
import { Button } from '@postdot/ui/components/button'
import { Input } from '@postdot/ui/components/input'
import { Textarea } from '@postdot/ui/components/textarea'
import { cn } from '@postdot/ui/lib/utils'
import { useId, useState } from 'react'

import { formatDate, formatMonthTitle, formatNumber } from '@/lib/format'
import { useLanguage } from '@/lib/i18n'
import { networkName, type MethodWords } from '@/lib/methods'
import { withFixedSpaces } from '@/lib/typography'
import * as m from '@/paraglide/messages.js'

const zone = () => Intl.DateTimeFormat().resolvedOptions().timeZone

/** What a method says, one order for each line. */
export function MethodLines({ lines }: { readonly lines: readonly string[] }) {
    const { locale } = useLanguage()
    return (
        <ol className="flex flex-col gap-2.5 text-sm leading-6">
            {lines.map((line, index) => (
                <li key={index} className="flex gap-3">
                    <span
                        aria-hidden="true"
                        className="w-3 shrink-0 text-muted-foreground tabular-nums">
                        {formatNumber(index + 1, locale)}
                    </span>
                    <span dir="auto" className="min-w-0 flex-1 break-words">
                        {withFixedSpaces(line)}
                    </span>
                </li>
            ))}
        </ol>
    )
}

/** The same post without and with a method, on two equal sides. */
export function MethodPair({
    without,
    using,
    name,
    beside,
}: {
    readonly without: string
    readonly using: string
    readonly name?: string | undefined
    /** There is room for two columns. */
    readonly beside: boolean
}) {
    const id = useId()
    const side = (key: string, title: string, text: string, plain: boolean) => (
        <section
            aria-labelledby={`${id}-${key}`}
            className={cn(
                'flex min-w-0 flex-col gap-1.5 rounded-md p-3.5 text-sm leading-6',
                plain ? 'bg-surface-inset text-muted-foreground' : 'bg-surface-raised'
            )}>
            <p id={`${id}-${key}`} className="font-medium">
                {withFixedSpaces(title)}
            </p>
            <p dir="auto" className="break-words whitespace-pre-wrap">
                {withFixedSpaces(text)}
            </p>
        </section>
    )
    return (
        <div className={cn('grid gap-2', beside && 'grid-cols-2')}>
            {side('without', m.method_without_label(), without, true)}
            {side(
                'with',
                name === undefined ? m.method_with_label() : m.method_with_name_label({ name }),
                using,
                false
            )}
        </div>
    )
}

const kinds: Readonly<Record<ReadingKind, () => string>> = {
    video: m.method_kind_video_label,
    image: m.method_kind_image_label,
    link: m.method_kind_link_label,
    quote: m.method_kind_quote_label,
    text: m.method_kind_text_label,
}

/** What was counted, as support for what is said above. */
function Figures({ portrait }: { readonly portrait: MethodPortrait }) {
    const { locale } = useLanguage()
    const { posts, from, to, perWeek, silentSince, measure } = portrait.figures
    const compared = portrait.figures.kinds.flatMap(kind =>
        kind.average === null ? [] : [{ ...kind, average: kind.average }]
    )
    const most = Math.max(...compared.map(kind => kind.average), 1)
    const month = (at: number) => formatMonthTitle(new Date(at), zone(), locale)
    return (
        <div className="flex flex-col gap-2 text-[13px] text-muted-foreground">
            <p>
                {[
                    m.method_posts_count({ count: posts }),
                    from === null || to === null
                        ? null
                        : month(from) === month(to)
                          ? month(to)
                          : m.method_period_label({ from: month(from), to: month(to) }),
                    perWeek === null
                        ? null
                        : m.method_rhythm_label({ number: formatNumber(perWeek, locale) }),
                ]
                    .filter(part => part !== null)
                    .join(', ')}
            </p>
            {silentSince === null ? null : (
                <p className="text-foreground">
                    {m.method_silent_message({
                        network: networkName(portrait),
                        date: formatDate(silentSince, zone(), locale),
                    })}
                </p>
            )}
            {measure === null ? null : compared.length < 2 ? (
                <p>{m.method_few_message()}</p>
            ) : (
                <div className="flex flex-col gap-1.5">
                    <p>{m.method_measure_label()}</p>
                    <ul className="flex flex-col gap-2">
                        {compared.map(({ kind, posts: count, average }) => (
                            <li key={kind} className="flex flex-col gap-1">
                                <span className="flex items-baseline gap-2">
                                    <span className="text-foreground">{kinds[kind]()}</span>
                                    <span className="min-w-0 flex-1">
                                        {m.method_posts_count({ count })}
                                    </span>
                                    <span className="font-medium text-foreground tabular-nums">
                                        {formatNumber(average, locale)}
                                    </span>
                                </span>
                                <span
                                    aria-hidden="true"
                                    className="h-1.5 rounded-[1px] bg-primary"
                                    style={{ width: `${Math.max(1, (average / most) * 100)}%` }}
                                />
                            </li>
                        ))}
                    </ul>
                </div>
            )}
        </div>
    )
}

/** One account: how it goes about it and sounds, moments that show it, then the figures. */
export function MethodPortraitCard({ portrait }: { readonly portrait: MethodPortrait }) {
    const id = useId()
    const network = networkName(portrait)
    return (
        <section
            aria-labelledby={id}
            className="flex min-w-0 flex-col gap-3 rounded-md bg-surface-raised p-3.5 text-sm leading-6">
            <p id={id} className="font-medium break-words">
                <bdi>{portrait.name}</bdi>{' '}
                <span className="text-[13px] font-normal text-muted-foreground">
                    {portrait.url === null ? (
                        network
                    ) : (
                        <a
                            href={portrait.url}
                            target="_blank"
                            rel="noopener noreferrer nofollow"
                            className="rounded-sm underline-offset-2 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring">
                            {network}
                        </a>
                    )}
                </span>
            </p>
            <div dir="auto" className="flex flex-col gap-1.5 break-words">
                {[portrait.does, portrait.sounds, portrait.never]
                    .filter(text => text !== '')
                    .map(text => (
                        <p key={text}>{withFixedSpaces(text)}</p>
                    ))}
            </div>
            {portrait.moments.length === 0 ? null : (
                <ul className="flex flex-col gap-2">
                    {portrait.moments.map((moment, index) => {
                        const words = (
                            <>
                                <span dir="auto" className="block break-words">
                                    {withFixedSpaces(moment.shows)}
                                </span>
                                <bdi
                                    dir="auto"
                                    className="block truncate text-[13px] text-muted-foreground">
                                    {moment.excerpt}
                                </bdi>
                            </>
                        )
                        return (
                            <li key={index} className="rounded-md bg-surface-inset px-3 py-2">
                                {moment.url === null ? (
                                    words
                                ) : (
                                    <a
                                        href={moment.url}
                                        target="_blank"
                                        rel="noopener noreferrer nofollow"
                                        className="block rounded-sm outline-none hover:[&>bdi]:underline focus-visible:ring-2 focus-visible:ring-ring">
                                        {words}
                                    </a>
                                )}
                            </li>
                        )
                    })}
                </ul>
            )}
            {portrait.unsure === '' ? null : (
                <p dir="auto" className="break-words text-muted-foreground">
                    {withFixedSpaces(portrait.unsure)}
                </p>
            )}
            <Figures portrait={portrait} />
        </section>
    )
}

/** The words of a method, each line written over in its place. */
export function MethodEditor({
    method,
    pending,
    saveLabel,
    onSave,
    onCancel,
}: {
    readonly method: Pick<ProjectMethod, 'name' | 'lines'>
    readonly pending: boolean
    readonly saveLabel: string
    readonly onSave: (words: MethodWords) => void
    readonly onCancel: () => void
}) {
    const { locale } = useLanguage()
    const [name, setName] = useState(method.name)
    const [lines, setLines] = useState(() =>
        method.lines.map((text, index) => ({ id: index, text }))
    )
    const [open, setOpen] = useState<number | null>(null)
    const write = (id: number, text: string) =>
        setLines(before => before.map(line => (line.id === id ? { id, text } : line)))
    const kept = lines.filter(line => line.text.trim() !== '')
    const add = () => {
        const id = Math.max(0, ...lines.map(line => line.id)) + 1
        setLines([...lines, { id, text: '' }])
        setOpen(id)
    }
    return (
        <form
            className="flex flex-col gap-3"
            onSubmit={event => {
                event.preventDefault()
                onSave({ name: name.trim(), lines: kept.map(line => line.text.trim()) })
            }}>
            <div className="flex flex-col gap-3 rounded-md bg-surface-raised p-3.5">
                <Input
                    aria-label={m.dot_name_label()}
                    dir="auto"
                    maxLength={methodNameMax}
                    disabled={pending}
                    value={name}
                    onChange={event => setName(event.target.value)}
                />
                <ol className="flex flex-col gap-1 text-sm leading-6">
                    {lines.map((line, index) => (
                        <li key={line.id} className="flex gap-2">
                            <span
                                aria-hidden="true"
                                className="w-4 shrink-0 pt-1.5 text-muted-foreground tabular-nums">
                                {formatNumber(index + 1, locale)}
                            </span>
                            {open === line.id ? (
                                <div className="flex min-w-0 flex-1 flex-col gap-2 pb-2">
                                    <Textarea
                                        autoFocus
                                        dir="auto"
                                        aria-label={m.method_line_label({ number: index + 1 })}
                                        maxLength={methodLineMax}
                                        disabled={pending}
                                        value={line.text}
                                        onChange={event => write(line.id, event.target.value)}
                                    />
                                    <div className="flex flex-wrap gap-1">
                                        <Button
                                            type="button"
                                            size="sm"
                                            variant="secondary"
                                            onClick={() => setOpen(null)}>
                                            {m.common_done()}
                                        </Button>
                                        <Button
                                            type="button"
                                            size="sm"
                                            variant="ghost"
                                            disabled={lines.length <= methodLinesMin}
                                            onClick={() => {
                                                setLines(lines.filter(item => item.id !== line.id))
                                                setOpen(null)
                                            }}>
                                            {m.method_remove_line_button()}
                                        </Button>
                                    </div>
                                </div>
                            ) : (
                                <button
                                    type="button"
                                    dir="auto"
                                    className="min-w-0 flex-1 rounded-sm px-1.5 py-1.5 text-start break-words outline-none hover:bg-surface-hover focus-visible:ring-2 focus-visible:ring-ring"
                                    onClick={() => setOpen(line.id)}>
                                    {withFixedSpaces(line.text)}
                                </button>
                            )}
                        </li>
                    ))}
                </ol>
                {lines.length >= methodLinesMax ? null : (
                    <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        className="self-start"
                        disabled={pending}
                        onClick={add}>
                        {m.method_add_line_button()}
                    </Button>
                )}
            </div>
            <div className="flex flex-wrap gap-2">
                <Button
                    type="submit"
                    size="lg"
                    disabled={pending || name.trim() === '' || kept.length < methodLinesMin}>
                    {saveLabel}
                </Button>
                <Button
                    type="button"
                    size="lg"
                    variant="ghost"
                    disabled={pending}
                    onClick={onCancel}>
                    {m.common_cancel()}
                </Button>
            </div>
        </form>
    )
}
