/**
 * A model for the product pictures: an OpenAI-compatible server that always gives the same
 * answers. Everything else in the picture is real: the tools run, the design is drawn.
 */
export const assistantQuestion =
    'Announce the reading evening with our template. It moves to Thursday 22 March, in green.'

const changesFor = (layers: readonly { id: string; text?: string }[]) => {
    const date = layers.find(({ text }) => text?.includes('15 March'))?.id
    return [
        { do: 'page', color: '#1d4a35' },
        ...(date === undefined
            ? []
            : [{ do: 'set', id: date, layer: { text: 'Thursday 22 March, 19:00' } }]),
    ]
}

/** The layers a read_designs answer listed, one JSON object per line. */
function listed(text: string): { id: string; text?: string }[] {
    return text.split('\n').flatMap(line => {
        const start = line.indexOf('{"id"')
        if (start === -1) return []
        try {
            return [JSON.parse(line.slice(start, line.lastIndexOf('}') + 1)) as { id: string }]
        } catch {
            return []
        }
    })
}

export function startDemoModel(project: () => string) {
    return Bun.serve({
        port: 0,
        hostname: '127.0.0.1',
        async fetch(request) {
            if (request.method === 'GET') return Response.json({ data: [{ id: 'your-model' }] })
            const { messages, tools } = (await request.json()) as {
                messages: { role: string; content: unknown }[]
                tools?: unknown[]
            }
            const results = messages.filter(({ role }) => role === 'tool')
            const call = (name: string, args: object) => ({
                role: 'assistant',
                tool_calls: [
                    {
                        index: 0,
                        id: `call-${results.length}`,
                        type: 'function',
                        function: { name, arguments: JSON.stringify(args) },
                    },
                ],
            })
            const from = 'Reading evening'
            const delta =
                tools === undefined || tools.length === 0
                    ? { role: 'assistant', content: 'Reading evening, moved' }
                    : results.length === 0
                      ? call('read_designs', { project: project(), design: from })
                      : results.length === 1
                        ? call('edit_design', {
                              project: project(),
                              name: 'Reading evening, 22 March',
                              from,
                              changes: changesFor(
                                  listed(
                                      JSON.stringify(results[0]!.content)
                                          .replaceAll('\\n', '\n')
                                          .replaceAll('\\"', '"')
                                  )
                              ),
                          })
                        : {
                              role: 'assistant',
                              content:
                                  'Here it is, from your **Reading evening** template: the new date, on a dark green page. The template itself is unchanged. Shall I draft the post for Mastodon and Bluesky with it?',
                          }
            const chunk = (value: object, reason: string | null) =>
                `data: ${JSON.stringify({ id: 'demo', object: 'chat.completion.chunk', model: 'demo', created: 1, choices: [{ index: 0, delta: value, finish_reason: reason }] })}\n\n`
            return new Response(
                `${chunk(delta, null)}${chunk({}, 'tool_calls' in delta ? 'tool_calls' : 'stop')}data: [DONE]\n\n`,
                { headers: { 'content-type': 'text/event-stream' } }
            )
        },
    })
}
