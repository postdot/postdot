import { expect, test } from 'bun:test'

import type { Command } from 'commander'

import { createProgram } from './program'

test('help is available without a connection, credential or network request', async () => {
    let help = ''
    const program = createProgram({
        writeOut: value => {
            help += value
        },
    })
    await expect(
        program.parseAsync(['media', 'upload', '--help'], { from: 'user' })
    ).rejects.toMatchObject({ code: 'commander.helpDisplayed', exitCode: 0 })
    expect(help).toContain('--content-type <type>')
    expect(help).toContain('--project <id>')
})

test('invalid options fail before attempting a remote operation', async () => {
    const program = createProgram({ jsonErrors: true })
    await expect(
        program.parseAsync(['--timeout-ms', '12ms', 'projects', 'list'], { from: 'user' })
    ).rejects.toMatchObject({ code: 'commander.invalidArgument' })
    await expect(
        createProgram({ jsonErrors: true }).parseAsync(['media', 'upload', '--project', 'p'], {
            from: 'user',
        })
    ).rejects.toMatchObject({ code: 'commander.missingMandatoryOptionValue' })
})

test('publication syntax rejects invalid batch identifiers and timestamps before a connection', async () => {
    const invalidCommands = [
        ['publications', 'schedule', '--publications', 'one,,two', '--at', '1'],
        ['publications', 'schedule', '--publications', 'one', '--at', '-1'],
        [
            'publications',
            'promote',
            '--publication',
            'p',
            '--expected-revision',
            '1.5',
            '--at',
            '1',
        ],
        ['publications', 'reconcile', '--publication', 'p', '--resolution', 'guess'],
    ]
    for (const args of invalidCommands)
        await expect(
            createProgram({ jsonErrors: true }).parseAsync(args, { from: 'user' })
        ).rejects.toMatchObject({ code: 'commander.invalidArgument' })
})

test('no command reuses a global option name, which the root command would capture', () => {
    const program = createProgram()
    const globalNames = new Set(program.options.map(option => option.attributeName()))
    const collisions: string[] = []
    const inspect = (command: Command, ancestors: readonly string[]) => {
        const path = [...ancestors, command.name()].join(' ')
        for (const option of command.options)
            if (globalNames.has(option.attributeName())) collisions.push(`${path} ${option.flags}`)
        for (const child of command.commands) inspect(child, [...ancestors, command.name()])
    }
    for (const command of program.commands) inspect(command, ['postdot'])
    expect(collisions).toEqual([])
})
