import { permissionLevels, type PermissionLevel } from '@postdot/core/assistant-permissions'
import { botNameMax, botPurposeMax, botsPerPersonDefault } from '@postdot/core/bots'
import { Button } from '@postdot/ui/components/button'
import { Input } from '@postdot/ui/components/input'
import { Textarea } from '@postdot/ui/components/textarea'
import { ToggleGroup, ToggleGroupItem } from '@postdot/ui/components/toggle-group'
import { GalleryAddIcon } from '@solar-icons/react/linear/gallery-add'
import { useQuery } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { useEffect, useId, useRef, useState } from 'react'

import { useAssistantWorkspace } from '@/components/assistant-workspace-context'
import { DotFace, dotFaces } from '@/components/dot-face'
import { EmptyState } from '@/components/empty-state'
import { levelWords } from '@/lib/assistant-permissions'
import { useDashboardGlobal } from '@/lib/dashboard-context'
import { readDashboardScope } from '@/lib/dashboard-scope'
import {
    botLimitMessage,
    botNames,
    dotRequest,
    dotsKey,
    newBotLabel,
    proposedBotName,
    useDots,
    useDotsClient,
    type Dot,
    type DotList,
} from '@/lib/dots'
import { useLanguage } from '@/lib/i18n'
import { formatMessageNumber } from '@/lib/message-number'
import * as m from '@/paraglide/messages.js'
import { getLocale } from '@/paraglide/runtime.js'

/** The projects shown before the person asks for all of them. */
const projectsShown = 6
export const chipClass =
    'h-auto min-h-9 max-w-full rounded-md bg-surface-control px-3 py-1.5 whitespace-normal text-foreground hover:bg-surface-control-hover data-pressed:bg-action data-pressed:text-action-foreground'

/** The faces, and the picture of one's own; shared with the page of a dot. */
export function DotFacePicker({
    face,
    picture = null,
    onFace,
    onPicture,
}: {
    readonly face: string
    readonly picture?: string | null
    readonly onFace: (face: string) => void
    /** Absent where a picture cannot be sent yet. */
    readonly onPicture?: (file: File) => void
}) {
    const input = useRef<HTMLInputElement>(null)
    return (
        <div className="flex flex-wrap items-center gap-1">
            <ToggleGroup
                aria-label={m.dot_face_label()}
                className="flex-wrap gap-1"
                value={picture === null ? [face] : []}
                onValueChange={([next]) => next !== undefined && onFace(next)}>
                {dotFaces.map((name, index) => (
                    <ToggleGroupItem
                        key={name}
                        value={name}
                        aria-label={m.dot_face_choice_label({
                            number: formatMessageNumber(index + 1),
                        })}
                        className="size-11 rounded-md p-0 hover:bg-surface-control data-pressed:bg-surface-selected">
                        <DotFace face={name} className="size-8" />
                    </ToggleGroupItem>
                ))}
            </ToggleGroup>
            {onPicture === undefined ? null : (
                <>
                    <input
                        ref={input}
                        type="file"
                        accept="image/png,image/jpeg,image/webp,image/gif"
                        tabIndex={-1}
                        aria-hidden="true"
                        className="sr-only"
                        onChange={event => {
                            const file = event.currentTarget.files?.[0]
                            if (file !== undefined) onPicture(file)
                            event.currentTarget.value = ''
                        }}
                    />
                    <Button
                        type="button"
                        variant="secondary"
                        aria-label={m.dot_face_own_label()}
                        aria-pressed={picture !== null}
                        className="size-11 p-0 aria-pressed:bg-surface-selected"
                        onClick={() => input.current?.click()}>
                        {picture === null ? (
                            <GalleryAddIcon aria-hidden="true" className="size-5" />
                        ) : (
                            <DotFace face={face} picture={picture} className="size-8" />
                        )}
                    </Button>
                </>
            )}
        </div>
    )
}

/** All the projects, or some of them. */
export function DotProjectPicker({
    value,
    first,
    among,
    all = true,
    labelledBy,
    disabled = false,
    onChange,
}: {
    readonly value: 'all' | readonly string[]
    /** The project to show before the others. */
    readonly first?: string | null
    /** The projects to choose from; every one of the person when left out. */
    readonly among?: readonly { readonly id: string; readonly name: string }[]
    /** Whether all of them, those to come included, may be chosen at once. */
    readonly all?: boolean
    readonly labelledBy: string
    readonly disabled?: boolean
    readonly onChange: (next: 'all' | readonly string[]) => void
}) {
    const own = useDashboardGlobal().projects
    const projects = among ?? own
    const [every, setEvery] = useState(false)
    const chosen = value === 'all' ? [] : value
    const sorted = projects.toSorted(
        (left, right) =>
            Number(right.id === first) - Number(left.id === first) ||
            Number(chosen.includes(right.id)) - Number(chosen.includes(left.id))
    )
    const shown = every ? sorted : sorted.slice(0, Math.max(projectsShown, chosen.length))
    return (
        <ToggleGroup
            multiple
            aria-labelledby={labelledBy}
            disabled={disabled}
            className="flex-wrap gap-1.5"
            value={value === 'all' ? ['all'] : [...value]}
            onValueChange={next => {
                if (next.includes('all') && value !== 'all') return onChange('all')
                const some = next.filter(id => id !== 'all')
                // Taking the last one away says nothing: a dot always takes care of something.
                if (some.length > 0) onChange(some)
            }}>
            {shown.map(({ id, name }) => (
                <ToggleGroupItem key={id} value={id} className={chipClass}>
                    <bdi className="min-w-0 break-words">{name}</bdi>
                </ToggleGroupItem>
            ))}
            {shown.length === sorted.length ? null : (
                <Button type="button" variant="ghost" onClick={() => setEvery(true)}>
                    {m.assistant_approval_all({ count: formatMessageNumber(sorted.length) })}
                </Button>
            )}
            {all ? (
                <ToggleGroupItem value="all" className={chipClass}>
                    {m.dot_projects_all_label()}
                </ToggleGroupItem>
            ) : null}
        </ToggleGroup>
    )
}

/** A few levels side by side, the chosen one filled, with what it means under them. */
export function DotSegments<Value extends string>({
    options,
    value,
    hint,
    labelledBy,
    disabled = false,
    onChange,
}: {
    readonly options: readonly { readonly value: Value; readonly label: string }[]
    readonly value: Value | null
    readonly hint: string
    readonly labelledBy: string
    readonly disabled?: boolean
    readonly onChange: (value: Value) => void
}) {
    return (
        <>
            <ToggleGroup
                aria-labelledby={labelledBy}
                className="w-full gap-0.5 rounded-md bg-surface-control"
                disabled={disabled}
                value={value === null ? [] : [value]}
                onValueChange={([next]) => next !== undefined && onChange(next as Value)}>
                {options.map(option => (
                    <ToggleGroupItem
                        key={option.value}
                        value={option.value}
                        className="h-auto min-h-9 min-w-0 flex-1 rounded-md px-2 py-1.5 whitespace-normal data-pressed:bg-action data-pressed:text-action-foreground">
                        {option.label}
                    </ToggleGroupItem>
                ))}
            </ToggleGroup>
            <p role="status" className="mt-2 text-[13px] text-muted-foreground">
                {hint}
            </p>
        </>
    )
}

export function DotLevelPicker({
    level,
    most = 'alone',
    ...rest
}: {
    readonly level: PermissionLevel | null
    /** The highest level that may be chosen. */
    readonly most?: PermissionLevel
    readonly labelledBy: string
    readonly disabled?: boolean
    readonly onChange: (level: PermissionLevel) => void
}) {
    return (
        <DotSegments
            {...rest}
            options={permissionLevels
                .slice(0, permissionLevels.indexOf(most) + 1)
                .map(value => ({ value, label: levelWords[value].label() }))}
            value={level}
            hint={level === null ? m.permission_level_mixed_hint() : levelWords[level].hint()}
        />
    )
}

const freedoms = [
    ['alone', m.dot_freedom_alone_label, m.dot_freedom_alone_hint],
    ['essential', m.dot_freedom_essential_label, m.dot_freedom_essential_hint],
] as const

/** Asked once, when a bot is created: nothing is chosen for the person. */
function BotFreedomQuestion({
    level,
    missing,
    labelledBy,
    onChange,
}: {
    readonly level: PermissionLevel | null
    readonly missing: boolean
    readonly labelledBy: string
    readonly onChange: (level: PermissionLevel) => void
}) {
    const id = useId()
    return (
        <>
            <ToggleGroup
                aria-labelledby={labelledBy}
                aria-describedby={`${id}-note`}
                className="w-full flex-col items-stretch gap-1.5"
                value={level === null ? [] : [level]}
                onValueChange={([next]) => next !== undefined && onChange(next as PermissionLevel)}>
                {freedoms.map(([value, label, hint]) => (
                    <ToggleGroupItem
                        key={value}
                        value={value}
                        className="group/freedom h-auto flex-col items-start gap-0.5 rounded-md bg-surface-control px-3.5 py-3 text-start whitespace-normal text-foreground hover:bg-surface-control-hover data-pressed:bg-action data-pressed:text-action-foreground">
                        <span className="text-[15px] font-medium">{label()}</span>
                        <span className="text-[13px] font-normal text-muted-foreground group-data-pressed/freedom:text-action-foreground/80">
                            {hint()}
                        </span>
                    </ToggleGroupItem>
                ))}
            </ToggleGroup>
            <p
                id={`${id}-note`}
                role={missing ? 'alert' : undefined}
                className={
                    missing
                        ? 'mt-2 text-[13px] text-destructive-foreground'
                        : 'mt-2 text-[13px] text-muted-foreground'
                }>
                {missing ? m.dot_freedom_missing_label() : m.dot_freedom_later_hint()}
            </p>
        </>
    )
}

export const headingClass = 'mt-6 mb-2 text-[13px] font-medium text-muted-foreground'

/** Its name, and in one sentence what it takes care of. */
export function BotIdentityFields({
    name,
    purpose,
    onName,
    onPurpose,
}: {
    readonly name: string
    readonly purpose: string
    readonly onName: (name: string) => void
    readonly onPurpose: (purpose: string) => void
}) {
    const id = useId()
    return (
        <>
            <Input
                aria-label={m.dot_name_label()}
                className="h-11 bg-surface-raised text-center text-base font-medium"
                maxLength={botNameMax}
                required
                value={name}
                onChange={event => onName(event.target.value)}
            />
            <label htmlFor={id} className={`block ${headingClass}`}>
                {m.dot_purpose_label()}
            </label>
            <Textarea
                id={id}
                // Empty, it shows its hint in the direction of Studio.
                dir={purpose === '' ? undefined : 'auto'}
                rows={1}
                className="min-h-11 resize-none bg-surface-raised py-2.5 field-sizing-content"
                maxLength={botPurposeMax}
                placeholder={m.dot_purpose_hint()}
                value={purpose}
                onChange={event => onPurpose(event.target.value)}
                onKeyDown={event => {
                    // One sentence: Enter sends the form, as in the field above.
                    if (event.key !== 'Enter' || event.nativeEvent.isComposing) return
                    event.preventDefault()
                    event.currentTarget.form?.requestSubmit()
                }}
            />
        </>
    )
}

/** A face, a name, its projects, and one button: the rest is said in the conversation. */
export function DotCreatePage() {
    useLanguage()
    const navigate = useNavigate()
    const client = useDotsClient()
    const { enabled, userId } = useAssistantWorkspace()
    const { projects } = useDashboardGlobal()
    const list = useDots(enabled)
    const dots = list.data?.dots ?? []
    const id = useId()
    const remembered = readDashboardScope(userId)?.projectId
    const current = projects.find(project => project.id === remembered) ?? projects[0]
    const [chosenFace, setFace] = useState<string>()
    const [chosenName, setName] = useState<string>()
    const [chosenProjects, setProjects] = useState<'all' | readonly string[]>()
    const [level, setLevel] = useState<PermissionLevel | null>(null)
    const [missing, setMissing] = useState(false)
    const [file, setFile] = useState<File>()
    const [picture, setPicture] = useState<string | null>(null)
    const [pending, setPending] = useState(false)
    const [failed, setFailed] = useState(false)
    const [purpose, setPurpose] = useState('')
    const most = list.data?.most ?? botsPerPersonDefault
    const full = dots.length >= most
    const wanted = botNames(m.dot_names_label()).join(',')
    const free = useQuery(
        {
            queryKey: ['dot-names', wanted],
            queryFn: ({ signal }) =>
                dotRequest<DotList>(`?names=${encodeURIComponent(wanted)}`, { signal }),
            enabled,
        },
        client
    ).data?.free
    useEffect(() => {
        if (file === undefined) return setPicture(null)
        const url = URL.createObjectURL(file)
        setPicture(url)
        return () => URL.revokeObjectURL(url)
    }, [file])

    const face =
        chosenFace ??
        dotFaces.find(name => dots.every(dot => dot.face !== name)) ??
        dotFaces[dots.length % dotFaces.length]!
    const name =
        chosenName ??
        proposedBotName(
            m.dot_names_label(),
            dots.map(dot => dot.name),
            free
        )
    const taking = chosenProjects ?? (current === undefined ? 'all' : [current.id])

    async function create() {
        if (pending || name.trim() === '') return
        if (level === null) return setMissing(true)
        setPending(true)
        setFailed(false)
        try {
            const dot = await dotRequest<Dot>('', {
                method: 'POST',
                body: {
                    name: name.trim(),
                    face,
                    projects: taking,
                    level,
                    language: getLocale(),
                    purpose: purpose.trim() === '' ? null : purpose.trim(),
                },
            })
            // A picture that cannot be used leaves the dot with the face that was drawn.
            if (file !== undefined)
                await dotRequest(`/${encodeURIComponent(dot.id)}/picture`, {
                    method: 'PUT',
                    body: file,
                }).catch(() => {})
            await client.invalidateQueries({ queryKey: dotsKey })
            await navigate({ to: '/dashboard/bots/$dotId', params: { dotId: dot.id } })
        } catch {
            setFailed(true)
            setPending(false)
        }
    }

    if (full)
        return (
            <main className="flex h-full items-center justify-center">
                <EmptyState titleLevel={1} title={botLimitMessage(most)} />
            </main>
        )
    return (
        <main className="flex min-h-full">
            <form
                className="m-auto flex w-full max-w-[24rem] flex-col justify-center px-4 py-8"
                onSubmit={event => {
                    event.preventDefault()
                    void create()
                }}>
                <h1 className="sr-only">{newBotLabel()}</h1>
                <DotFace face={face} picture={picture} className="mx-auto mb-5 size-28" />
                <div className="mx-auto mb-4">
                    <DotFacePicker
                        face={face}
                        picture={picture}
                        onFace={next => {
                            setFile(undefined)
                            setFace(next)
                        }}
                        onPicture={setFile}
                    />
                </div>
                <BotIdentityFields
                    name={name}
                    purpose={purpose}
                    onName={setName}
                    onPurpose={setPurpose}
                />
                <h2 id={`${id}-projects`} className={headingClass}>
                    {m.nav_projects()}
                </h2>
                <DotProjectPicker
                    value={taking}
                    first={current?.id}
                    labelledBy={`${id}-projects`}
                    onChange={setProjects}
                />
                <h2 id={`${id}-level`} className={headingClass}>
                    {m.dot_freedom_label()}
                </h2>
                <BotFreedomQuestion
                    level={level}
                    missing={missing && level === null}
                    labelledBy={`${id}-level`}
                    onChange={setLevel}
                />
                {failed ? (
                    <p role="alert" className="mt-4 text-sm text-destructive-foreground">
                        {m.dot_create_failed_label()}
                    </p>
                ) : null}
                <Button
                    type="submit"
                    className="mt-5 h-11 w-full text-[15px]"
                    disabled={pending || name.trim() === ''}>
                    <bdi>{m.dot_create_button({ name: name.trim() })}</bdi>
                </Button>
            </form>
        </main>
    )
}
