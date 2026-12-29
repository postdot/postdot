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

test.each([
    'analytics settings set --enable --disable',
    'analytics settings set --steps 1,bad,6',
    'feeds switch --project p',
    'feeds installation set --enable --disable',
    'settings error-reporting save --enabled maybe',
    'settings composer-assist save --enabled maybe',
    'projects signatures edit --project p --id s --revision 1 --default maybe',
    'projects marketing set --project p --enabled maybe --confirm',
    'projects posts marketing set --project p --post a --utm-opt-out maybe --confirm',
    'projects posts marketing set --project p --post a --confirm',
])('reports invalid flags with exit 2 for %s', args => {
    const result = Bun.spawnSync(
        [
            process.execPath,
            '--no-env-file',
            import.meta.dir + '/main.ts',
            '--json',
            ...args.split(' '),
        ],
        {
            env: {
                POSTDOT_CONFIG_DIR: import.meta.dir + '/unused-config',
                POSTDOT_URL: 'http://127.0.0.1:1',
                POSTDOT_API_KEY: 'test-key',
            },
        }
    )
    expect(result.exitCode).toBe(2)
    expect(JSON.parse(result.stderr.toString()).error).toMatchObject({
        code: 'invalid_input',
        message: expect.stringContaining('--'),
    })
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

test('analytics reads and the collection setting are reachable without a remote call', async () => {
    const help: string[] = []
    const program = createProgram({
        writeOut: value => {
            help.push(value)
        },
    })
    for (const args of [
        ['analytics', 'top-publications', '--help'],
        ['analytics', 'best-time-matrix', '--help'],
        ['analytics', 'workspace', '--help'],
        ['analytics', 'provider-metrics', '--help'],
        ['analytics', 'settings', 'get', '--help'],
        ['analytics', 'settings', 'set', '--help'],
    ]) {
        await expect(program.parseAsync(args, { from: 'user' })).rejects.toMatchObject({
            code: 'commander.helpDisplayed',
            exitCode: 0,
        })
    }
    const text = help.join('')
    expect(text).toContain('--bucket-hours <count>')
    expect(text).toContain('--steps <hours>')
})

test('a bad day count fails before the analytics command reaches the server', async () => {
    const program = createProgram({ jsonErrors: true })
    await expect(
        program.parseAsync(['analytics', 'top-publications', '--days', '0'], { from: 'user' })
    ).rejects.toMatchObject({ code: 'commander.invalidArgument' })
})

test('a caller that always confirms is never told the option does not exist', () => {
    const walk = (command: Command): Command[] =>
        command.commands.length === 0 ? [command] : command.commands.flatMap(walk)
    const without = walk(createProgram()).filter(
        command => !command.options.some(({ long }) => long === '--confirm')
    )
    expect(without.map(command => command.name())).toEqual([])
})

test('a channel takes any platform the server knows, or a definition of its own', async () => {
    const create = createProgram()
        .commands.find(command => command.name() === 'channels')!
        .commands.find(command => command.name() === 'create')!
    const preset = create.options.find(({ long }) => long === '--preset')!
    expect(preset.argChoices).toBeUndefined()
    expect(create.options.some(({ long }) => long === '--profile-file')).toBe(true)
})
