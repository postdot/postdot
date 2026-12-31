import { projectMethodsMax, type ProjectMethod, type ReadingFigures } from '@postdot/core'

import { fewPosts } from './figures'
import type { MethodsInContext, ReadingResult } from './methods'

/** What a model reads of the methods of a project: their names, and when each one serves. */
export function methodLines(
    project: string,
    { kept, offered }: MethodsInContext,
    plain: (text: string) => string
): string {
    return [
        kept.length === 0
            ? ''
            : `Methods ${project} uses for its posts. Before you write a post one of them serves, use_method, then follow what it says. The guidelines win over a method.\n${kept
                  .map(
                      ({ id, name, serves }) =>
                          `- “${plain(name)}” (${id})${serves === '' ? '' : `: ${plain(serves)}`}`
                  )
                  .join('\n')}`,
        offered.length === 0
            ? ''
            : `Methods ${project} does not know yet. The first post they ask for that one of these clearly serves, by the project or by the subject, starts with use_method, in place of create_draft and propose_versions: they see the same post without and with it, and choose. That is how they learn that methods exist. One at a time; when none serves, say nothing of methods.\n${offered
                  .map(({ key, name, serves }) => `- ${key} (“${plain(name)}”): ${serves}`)
                  .join('\n')}`,
        kept.length >= projectMethodsMax
            ? ''
            : 'The best method is made to measure. When they admire an account, or ask what works for them, open_tools "methods", then read_accounts and propose_method.',
    ]
        .filter(line => line !== '')
        .join('\n')
}

/** A method that was shown, and what became of it, for the model. */
export function methodSummary(
    method: Pick<ProjectMethod, 'id' | 'name' | 'state'>,
    plain: (text: string) => string
): string {
    const became = {
        waiting: 'no answer yet',
        kept: 'they keep it',
        refused: 'they said no',
        removed: 'they removed it since',
    }[method.state]
    return `the method “${plain(method.name)}” (${method.id}): ${became}`
}

const dayOf = (at: number) => new Date(at).toISOString().slice(0, 10)
const kindNames = {
    video: 'with a video',
    image: 'with a picture',
    link: 'with a link',
    quote: 'quoting another post',
    text: 'text alone',
} as const

function figuresText(figures: ReadingFigures): string {
    const { posts, from, to, perWeek, silentSince, measure, kinds } = figures
    const compared = kinds.filter(kind => kind.average !== null)
    return [
        `${posts} posts${from === null || to === null ? '' : ` from ${dayOf(from)} to ${dayOf(to)}`}${perWeek === null ? '' : `, ${perWeek} a week`}.`,
        silentSince === null
            ? to === null
                ? ''
                : 'Still active there.'
            : `SILENT HERE since ${dayOf(silentSince)}: say on which network this was read and since when it is silent, then look where they point, or ask where they are active.`,
        measure === null
            ? 'No reactions are shown here: say nothing of what works.'
            : compared.length === 0
              ? 'Too few posts of one kind to compare likes.'
              : `Likes for a post, on average: ${compared.map(({ kind, posts, average }) => `${kindNames[kind]} ${average} (${posts} posts)`).join('; ')}.`,
        posts >= fewPosts
            ? ''
            : 'FEW POSTS: do the method all the same, from how they speak, and write in unsure what so little does not allow to say.',
    ]
        .filter(line => line !== '')
        .join('\n')
}

/** Posts worth reading: those that were liked most, the latest, and those nobody noticed. */
function chosenPosts(result: Extract<ReadingResult, { reading: unknown }>): readonly number[] {
    const { posts } = result.reading
    const all = posts.map((_, index) => index).filter(index => posts[index]!.text !== '')
    const liked = all
        .filter(index => posts[index]!.likes !== null)
        .sort((a, b) => posts[b]!.likes! - posts[a]!.likes!)
    return [...new Set([...liked.slice(0, 10), ...all.slice(0, 10), ...liked.slice(10).slice(-4)])]
}

export function readingsText(results: readonly ReadingResult[]): string {
    return results
        .map(result => {
            if ('found' in result)
                return `“${result.asked}” is a name. ${
                    result.found.length === 0
                        ? `No account carries it on ${result.place}: ask for its address, or for a few posts they like.`
                        : `Accounts that carry it on ${result.place}. When one is clearly the right one, read_accounts with its address; otherwise ask which.\n${result.found.map(({ address, name, about, followers }) => `- ${address} ${name}, ${followers} followers: ${about}`).join('\n')}`
                }`
            const elsewhere =
                result.elsewhere.length === 0
                    ? ''
                    : `\nThey point at: ${result.elsewhere.join(', ')}`
            if (!('reading' in result))
                return `“${result.asked}” was not read. ${result.why} Read another place where they publish, or ask for three or four posts they paste here (pasted). When you have a browser that is signed in there, you may read it with it. Say it in one sentence, without a lecture.${elsewhere}`
            const { reading } = result
            return `# ${reading.name}, reading ${reading.id}, on ${reading.network === 'project' ? 'their own channel' : (reading.place ?? reading.network)}${reading.url === null ? '' : ` (${reading.url})`}\n${figuresText(reading.figures)}${elsewhere}\n${chosenPosts(
                result
            )
                .map(index => {
                    const post = reading.posts[index]!
                    return `${index + 1}. ${post.at === null ? '' : `${dayOf(post.at)}, `}${post.likes === null ? '' : `${post.likes} likes, `}${kindNames[post.kind]}: ${post.text.replace(/\s+/g, ' ').slice(0, 320)}`
                })
                .join('\n')}`
        })
        .join('\n\n')
}
