/**
 * Evaluates the Studio assistant with a real model (AI-710). Against a disposable installation
 * whose assistant settings already hold a provider key, it seeds a project, plays requests in
 * French, English and German through the Studio routes, approves every card, and checks the
 * resulting publications. It changes the configured model and writes data: never run it against
 * an installation people use.
 *
 *   POSTDOT_URL=http://127.0.0.1:3000 POSTDOT_EVAL_EMAIL=… POSTDOT_EVAL_PASSWORD=… \
 *     bun scripts/assistant-eval.ts nvidia/nemotron-3-ultra-550b-a55b:free
 *
 * The account must be an installation administrator. Times are relative to the day of the run in
 * Europe/Paris; `paris` assumes winter time (UTC+1), so adjust it for a summer run.
 */
import type { AssistantBlock } from '../packages/core/src/assistant-block'

const model = process.argv[2]
if (model === undefined) throw new Error('Usage: bun scripts/assistant-eval.ts <model>')
const base = process.env.POSTDOT_URL ?? 'http://127.0.0.1:3000'
const signIn = await fetch(`${base}/api/auth/sign-in/email`, {
    method: 'POST',
    headers: { origin: base, 'content-type': 'application/json' },
    body: JSON.stringify({
        email: process.env.POSTDOT_EVAL_EMAIL,
        password: process.env.POSTDOT_EVAL_PASSWORD,
    }),
})
if (!signIn.ok) throw new Error(`Sign-in failed: ${signIn.status}`)
const cookie = signIn.headers
    .getSetCookie()
    .map(value => value.split(';')[0])
    .join('; ')
const headers = { cookie, origin: base, 'content-type': 'application/json' }
const api = async (method: string, path: string, body?: unknown) => {
    const response = await fetch(base + path, {
        method,
        headers,
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
    const text = await response.text()
    return { status: response.status, body: text ? JSON.parse(text) : null }
}
const paris = (y: number, mo: number, d: number, h: number, mi = 0) => {
    // Paris is UTC+1 in winter.
    return Date.UTC(y, mo - 1, d, h - 1, mi)
}
const today = new Date(new Date().toLocaleString('en-US', { timeZone: 'Europe/Paris' }))
/** The Paris calendar day `offset` days from today, at `hour`. */
const day = (offset: number, hour: number) => {
    const date = new Date(today.getFullYear(), today.getMonth(), today.getDate() + offset)
    return paris(date.getFullYear(), date.getMonth() + 1, date.getDate(), hour)
}
const dayLabel = (offset: number) =>
    new Date(today.getFullYear(), today.getMonth(), today.getDate() + offset).toLocaleDateString(
        'en-US',
        { month: 'long', day: 'numeric' }
    )

// Settings: same key, chosen model.
const current = (await api('GET', '/api/settings/assistant')).body
await api('PUT', '/api/settings/assistant', {
    ...current,
    model,
    models: [{ id: model }],
    hasApiKey: undefined,
    source: undefined,
})

// Seed a fresh project.
const stamp = Date.now().toString(36)
const project = (
    await api('POST', '/api/projects', { name: `Eval ${stamp}`, timeZone: 'Europe/Paris' })
).body.project
const channel = async (name: string, profile = 'manual-message') =>
    (await api('POST', `/api/projects/${project.id}/channels`, { name, profile })).body.channel
const newsletter = await channel('Newsletter')
const blog = await channel('Blog')
const post = async (
    title: string,
    text: string,
    channelId: string,
    scheduledAt?: number,
    deliveryMode: 'manual' | 'automatic' = 'manual'
) =>
    (
        await api('POST', `/api/projects/${project.id}/posts`, {
            title,
            sourceContent: { body: { text, format: 'plain_text' }, media: [] },
            publications: [
                {
                    channelId,
                    deliveryMode,
                    ...(scheduledAt === undefined ? {} : { scheduledAt }),
                },
            ],
        })
    ).body
const release = await post('Release notes', 'Version 0.1 is out.', newsletter.id, day(2, 18))
const webinar = await post('Webinar', 'Join our webinar on Thursday.', blog.id, day(3, 11))
await post('Ideas', 'Three ideas for December.', blog.id)
const bluesky = await channel('Bluesky', 'bluesky')
const measured = await post(
    'Analytics example',
    'Saved engagement example.',
    bluesky.id,
    undefined,
    'automatic'
)
const publications = async () =>
    (await api('GET', `/api/projects/${project.id}/publications?limit=100`)).body.publications as {
        id: string
        postTitle: string | null
        sourceExcerpt: string | null
        channelName: string
        state: string
        scheduledAt: number | null
    }[]

interface Result {
    tools: string[]
    blocks: AssistantBlock[]
    invalid: number
    answer: string
    seconds: number
    approvals: number
    failure: string | null
}

async function converse(message: string): Promise<Result> {
    // Each scenario runs in a fresh conversation on the model under test (AI-719).
    await api('DELETE', '/api/assistant/history')
    const created = await api('POST', '/api/assistant/conversations')
    const conversation = `conversationId=${encodeURIComponent(String(created.body?.id))}`
    await api('PATCH', `/api/assistant/conversations/${created.body?.id}`, { model })
    const controller = new AbortController()
    const stream = await fetch(`${base}/api/assistant/stream?${conversation}`, {
        headers,
        signal: controller.signal,
    })
    const reader = stream.body!.getReader()
    const decoder = new TextDecoder()
    const result: Result = {
        tools: [],
        blocks: [],
        invalid: 0,
        answer: '',
        seconds: 0,
        approvals: 0,
        failure: null,
    }
    const approved = new Set<string>()
    let buffer = ''
    let sawRunning = false
    let running = false
    const started = performance.now()
    const sent = await api('POST', `/api/assistant/messages?${conversation}`, {
        projectId: project.id,
        text: message,
    })
    if (sent.status !== 200) throw new Error(`send failed ${JSON.stringify(sent.body)}`)
    const deadline = started + 300_000
    while (performance.now() < deadline) {
        const chunk = await Promise.race([
            reader.read(),
            new Promise<{ done: true; value: undefined }>(resolve =>
                setTimeout(() => resolve({ done: true, value: undefined }), 30_000)
            ),
        ])
        if (chunk.value !== undefined) buffer += decoder.decode(chunk.value)
        const events = buffer.split('\n\n')
        buffer = events.pop() ?? ''
        for (const event of events) {
            const line = event.split('\n').find(item => item.startsWith('data: '))
            if (line === undefined) continue
            const frame = JSON.parse(line.slice(6))
            for (const entry of frame.entries ?? []) {
                if (entry.role === 'assistant') {
                    for (const call of entry.toolCalls ?? []) result.tools.push(call.name)
                    if (entry.text) result.answer = entry.text
                }
                if (entry.role === 'tool' && entry.block) result.blocks.push(entry.block)
                if (entry.role === 'tool' && entry.isError) {
                    result.invalid++
                    result.answer = result.answer || ''
                    console.log(`    tool error: ${entry.text.slice(0, 160).replace(/\n/g, ' ')}`)
                }
            }
            for (const card of frame.approvals ?? []) {
                if (approved.has(card.callId)) continue
                approved.add(card.callId)
                result.approvals++
                console.log(`    approve ${card.name} ${JSON.stringify(card.arguments)}`)
                await api('POST', `/api/assistant/approvals?${conversation}`, {
                    callId: card.callId,
                    allow: true,
                })
            }
            if (frame.running !== undefined) {
                running = frame.running
                if (running) sawRunning = true
            }
            if (frame.failure) result.failure = frame.failure
        }
        if (sawRunning && !running) break
    }
    controller.abort()
    result.seconds = Math.round((performance.now() - started) / 100) / 10
    return result
}

// The requests are in French, English and German on purpose.
/* cspell:disable */
const scenarios: { name: string; message: string; check: (result: Result) => Promise<boolean> }[] =
    [
        {
            name: 'A list (fr)',
            message:
                'Qu’est-ce qui est programmé dans ce projet ? Réponds avec une liste en texte.',
            check: async result =>
                result.tools.includes('list_publications') &&
                result.answer.includes('Release notes') &&
                result.answer.includes('Webinar'),
        },
        {
            name: 'B draft then schedule (fr)',
            message:
                'Crée un brouillon pour la Newsletter avec le texte « La version 0.2 arrive mardi. », puis programme-le pour demain à 10 h.',
            check: async result =>
                result.tools.includes('create_draft') &&
                (await publications()).some(
                    item =>
                        item.sourceExcerpt?.includes('0.2') === true &&
                        item.state === 'scheduled' &&
                        item.scheduledAt === day(1, 10)
                ),
        },
        {
            name: 'C reschedule by title (en)',
            message: `Move the Release notes publication to ${dayLabel(10)} at 9am.`,
            check: async () =>
                (await publications()).find(item => item.id === release.publications[0].id)
                    ?.scheduledAt === day(10, 9),
        },
        {
            name: 'D cancel (fr)',
            message: 'Annule la publication du webinar.',
            check: async () =>
                (await publications()).find(item => item.id === webinar.publications[0].id)
                    ?.state === 'cancelled',
        },
        {
            name: 'E manual due (de)',
            message: 'Welche Veröffentlichungen muss ich in den nächsten Tagen von Hand posten?',
            // After C moved Release notes beyond the week, the only one is the 0.2 draft from B.
            check: async result => result.tools.length > 0 && result.answer.includes('0.2'),
        },
        {
            // AI-718: answers give the exact Studio path from tool results; Studio turns it into
            // an Open beside action whether the model wrote a Markdown link or a bare path.
            name: 'F link to a page (en)',
            message: 'Where can I open the Ideas publication in Studio?',
            check: async result => {
                const ideas = (await publications()).find(item => item.postTitle === 'Ideas')
                return (
                    ideas !== undefined &&
                    result.answer.includes(
                        `/dashboard/projects/${project.id}/publications/${ideas.id}`
                    )
                )
            },
        },
        {
            name: 'G next week calendar (en)',
            message: "Show me next week's calendar.",
            check: async result =>
                result.tools.includes('show_calendar') &&
                result.blocks.some(
                    block => block.kind === 'calendar-extract' && block.view === 'week'
                ),
        },
        {
            name: 'H interactive choices (en)',
            message: 'Ask me which channel to use. Let me choose between Newsletter and Blog.',
            check: async result =>
                result.tools.includes('show_choices') &&
                result.blocks.some(
                    block =>
                        block.kind === 'choices' &&
                        block.options.length === 2 &&
                        block.options.includes('Newsletter') &&
                        block.options.includes('Blog')
                ),
        },
        {
            name: 'I channel preview (en)',
            message: 'Show me how the Release notes post will look on the Newsletter.',
            check: async result =>
                result.tools.includes('show_post_preview') &&
                result.blocks.some(
                    block =>
                        block.kind === 'post-preview' &&
                        block.publicationId === release.publications[0].id
                ),
        },
        {
            name: 'J filtered queue (en)',
            message: 'Show the Queue for Blog drafts.',
            check: async result =>
                result.tools.includes('show_publications') &&
                result.blocks.some(
                    block =>
                        block.kind === 'publication-list' &&
                        block.channelId === blog.id &&
                        block.state === 'draft'
                ),
        },
        {
            name: 'K chart from saved history (en)',
            message:
                'Show a Bluesky likes chart for the Analytics example channel version last month, even if there are no saved readings.',
            check: async result =>
                result.tools.includes('show_performance') &&
                result.blocks.some(
                    block =>
                        block.kind === 'performance-chart' &&
                        block.publicationId === measured.publications[0].id &&
                        block.metric === 'likeCount' &&
                        block.from !== undefined &&
                        block.to !== undefined
                ),
        },
    ]
/* cspell:enable */

console.log(`model ${model}`)
const rows: string[] = []
for (const scenario of scenarios) {
    console.log(`  ${scenario.name}`)
    const result = await converse(scenario.message)
    const ok =
        (await scenario.check(result)) &&
        result.failure === null &&
        (result.answer !== '' || result.blocks.length > 0)
    console.log(
        `    tools: ${result.tools.join(', ') || 'none'} | errors ${result.invalid} | ${result.seconds} s`
    )
    console.log(`    answer: ${result.answer.slice(0, 300).replace(/\n/g, ' ')}`)
    rows.push(
        `${ok ? 'PASS' : 'FAIL'} ${scenario.name} | ${result.tools.length} calls, ${result.invalid} errors, ${result.approvals} approvals, ${result.seconds} s${result.failure ? ` | failure ${result.failure}` : ''}`
    )
}
console.log(rows.join('\n'))

// Composer writing help (stateless proposals): the installation switch on, then one
// proposal per action shape. The endpoint refuses while the switch is off.
const refused = await api('POST', '/api/assistant/composer-assist', {
    action: 'improve',
    projectId: project.id,
    scope: { kind: 'shared' },
    field: 'body',
    text: 'The release notes for version 0.2 are ready.',
})
console.log(`composer assist off: ${refused.status} (expect 404)`)

await api('PUT', '/api/settings/composer-assist', { enabled: true })

interface ComposerProposal {
    kind: string
    proposedText?: string
    versions?: { channelName: string; proposedText: string }[]
    warnings?: { code: string }[]
}

const assist = async (body: unknown): Promise<{ status: number; proposal: ComposerProposal }> => {
    const response = await api('POST', '/api/assistant/composer-assist', body)
    return { status: response.status, proposal: (response.body ?? {}) as ComposerProposal }
}

const composerRows: string[] = []
const composerScenarios: {
    name: string
    body: unknown
    check: (proposal: ComposerProposal) => boolean
}[] = [
    {
        name: 'L improve (en)',
        body: {
            action: 'improve',
            projectId: project.id,
            scope: { kind: 'shared' },
            field: 'body',
            text: 'The release notes for version 0.2 are ready.',
        },
        check: proposal =>
            proposal.kind === 'single' &&
            typeof proposal.proposedText === 'string' &&
            proposal.proposedText.length > 10,
    },
    {
        name: 'M translate to fr',
        body: {
            action: 'translate',
            projectId: project.id,
            scope: { kind: 'shared' },
            field: 'body',
            text: 'The release notes for version 0.2 are ready.',
            targetLanguage: 'fr',
        },
        check: proposal =>
            proposal.kind === 'single' &&
            typeof proposal.proposedText === 'string' &&
            proposal.proposedText !== 'The release notes for version 0.2 are ready.',
    },
    {
        name: 'N adapt for two channels',
        body: {
            action: 'adapt-channel',
            projectId: project.id,
            scope: { kind: 'shared' },
            field: 'body',
            text: 'The release notes for version 0.2 are ready. https://example.com/release',
            channels: [
                {
                    targetId: 't-news',
                    channelId: 'c-news',
                    channelName: 'Newsletter',
                    maxLength: 500,
                },
                { targetId: 't-x', channelId: 'c-x', channelName: 'X', maxLength: 280 },
            ],
        },
        check: proposal =>
            proposal.kind === 'adapt' &&
            proposal.versions?.length === 2 &&
            proposal.versions.every(version => version.proposedText.length > 0),
    },
]

for (const scenario of composerScenarios) {
    const { status, proposal } = await assist(scenario.body)
    const ok = status === 200 && scenario.check(proposal)
    composerRows.push(`${ok ? 'PASS' : 'FAIL'} ${scenario.name} | status ${status}`)
    console.log(`  ${scenario.name}: ${ok ? 'PASS' : 'FAIL'} (status ${status})`)
}

await api('PUT', '/api/settings/composer-assist', { enabled: false })
console.log(composerRows.join('\n'))
process.exit(0)
