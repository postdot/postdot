import type { AssistantBlock } from '@postdot/core'
import { botFaces, type BotChoice, type BotProposal } from '@postdot/core/bots'
import { Button, buttonVariants } from '@postdot/ui/components/button'
import { Link } from '@tanstack/react-router'
import { useId, useState } from 'react'

import { DotFace } from '@/components/dot-face'
import {
    BotIdentityFields,
    DotFacePicker,
    DotLevelPicker,
    DotProjectPicker,
    headingClass,
} from '@/components/dots/dot-create-page'
import { levelWords } from '@/lib/assistant-permissions'
import { newBotLabel } from '@/lib/dots'
import { formatList } from '@/lib/format'
import { useLanguage } from '@/lib/i18n'
import { withFixedSpaces } from '@/lib/typography'
import * as m from '@/paraglide/messages.js'

/**
 * A bot somebody proposes: who it would be, what for, where, and what it may do alone. It is read
 * first; everything can be changed in place, within what its author may give.
 */
export function BotCard({
    proposal,
    pending,
    onCreate,
    onRefuse,
}: {
    readonly proposal: BotProposal
    readonly pending: boolean
    readonly onCreate: (choice: BotChoice) => void
    readonly onRefuse: () => void
}) {
    const { locale } = useLanguage()
    const id = useId()
    const [bot, setBot] = useState<BotChoice>(() => ({
        name: proposal.name,
        face: proposal.face,
        purpose: proposal.purpose,
        projects: proposal.projects,
        level: proposal.level,
    }))
    const [editing, setEditing] = useState(false)
    const change = (next: Partial<BotChoice>) => setBot(current => ({ ...current, ...next }))
    const name = bot.name.trim()
    const projects =
        bot.projects === 'all'
            ? m.dot_projects_all_label()
            : formatList(
                  proposal.within.projects
                      .filter(project => bot.projects.includes(project.id))
                      .map(project => project.name),
                  locale
              )
    return (
        <form
            data-bot-card
            aria-label={newBotLabel()}
            className="flex w-full max-w-[30rem] flex-col gap-3 rounded-md bg-surface-raised p-4"
            onSubmit={event => {
                event.preventDefault()
                if (name === '' || pending) return
                // Enter in a field ends the change; creating it is a press on its own button.
                if ((event.nativeEvent as SubmitEvent).submitter === null) setEditing(false)
                else onCreate({ ...bot, name })
            }}
            onKeyDown={event => {
                if (event.key !== 'Enter' || !(event.target instanceof HTMLInputElement)) return
                if (event.nativeEvent.isComposing) return
                event.preventDefault()
                if (name !== '') setEditing(false)
            }}>
            <p className="text-[13px] text-muted-foreground">{newBotLabel()}</p>
            {editing ? (
                <div>
                    <DotFacePicker face={bot.face} onFace={face => change({ face })} />
                    <div className="mt-3">
                        <BotIdentityFields
                            name={bot.name}
                            purpose={bot.purpose}
                            onName={value => change({ name: value })}
                            onPurpose={purpose => change({ purpose })}
                        />
                    </div>
                    <p id={`${id}-projects`} className={headingClass}>
                        {m.nav_projects()}
                    </p>
                    <DotProjectPicker
                        value={bot.projects}
                        among={proposal.within.projects}
                        all={proposal.within.all}
                        labelledBy={`${id}-projects`}
                        onChange={next => change({ projects: next })}
                    />
                    <p id={`${id}-level`} className={headingClass}>
                        {m.dot_alone_label()}
                    </p>
                    <DotLevelPicker
                        level={bot.level}
                        most={proposal.within.level}
                        labelledBy={`${id}-level`}
                        onChange={level => level !== 'alone' && change({ level })}
                    />
                </div>
            ) : (
                <div className="flex items-start gap-3.5">
                    <DotFace face={bot.face} className="size-14" />
                    <div className="min-w-0 flex-1">
                        <p className="text-base font-semibold break-words">
                            <bdi>{name}</bdi>
                        </p>
                        {bot.purpose === '' ? null : (
                            <p dir="auto" className="text-sm break-words">
                                {withFixedSpaces(bot.purpose)}
                            </p>
                        )}
                        <p className="mt-1.5 text-[13px] break-words text-muted-foreground">
                            <bdi>{projects}</bdi>
                        </p>
                        <p className="text-[13px] text-muted-foreground">
                            {levelWords[bot.level].hint()}
                        </p>
                    </div>
                </div>
            )}
            <div className="flex flex-wrap gap-2">
                <Button
                    type="submit"
                    size="lg"
                    className="flex-1"
                    disabled={pending || name === ''}>
                    <bdi>{m.dot_create_button({ name })}</bdi>
                </Button>
                {editing ? null : (
                    <Button
                        type="button"
                        size="lg"
                        variant="secondary"
                        className="flex-1"
                        disabled={pending}
                        onClick={() => setEditing(true)}>
                        {m.common_edit()}
                    </Button>
                )}
                <Button
                    type="button"
                    size="lg"
                    variant="secondary"
                    className="flex-1"
                    disabled={pending}
                    onClick={onRefuse}>
                    {m.assistant_decline()}
                </Button>
            </div>
        </form>
    )
}

/** A bot that was just created here, and the way to it. */
export function BotReady({
    bot,
}: {
    readonly bot: Pick<Extract<AssistantBlock, { kind: 'bot' }>, 'dotId' | 'name' | 'face'>
}) {
    const face = botFaces.find(item => item === bot.face) ?? botFaces[0]
    return (
        <div data-bot-ready className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <DotFace face={face} className="size-8" />
            <p className="min-w-0 flex-1 text-sm">{m.dot_ready_label({ name: bot.name })}</p>
            <Link
                to="/dashboard/bots/$dotId"
                params={{ dotId: bot.dotId }}
                className={buttonVariants({ variant: 'secondary' })}>
                <bdi>{m.dot_open_button({ name: bot.name })}</bdi>
            </Link>
        </div>
    )
}
