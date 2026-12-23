/**
 * Which recorded changes of a project its open pages are told about.
 *
 * A rule rather than a list. The list was copied on both sides and fell behind forty kinds of
 * change: a post deleted, restored or bulk-edited by a colleague, a confirmed plan or a new idea
 * never reached the other tabs. An event carries a name and an identifier, never content, and the
 * page reads what it may read; so a change is announced unless there is a reason not to.
 */
const subjectOfFamily: Readonly<Record<string, string>> = {
    campaign: 'campaign',
    channel: 'channel',
    idea: 'post',
    post: 'post',
    post_comment: 'post_comment',
    project: 'project',
    project_tag: 'project_tag',
    publication: 'publication',
    publication_first_comment: 'publication_first_comment',
    publication_reply: 'publication_reply',
    publisher: 'publisher',
}

/** Of a connected account, a page only needs to know that it came or went. */
const announcedPublisherEvents = new Set(['publisher.connected', 'publisher.disconnected'])

/** What an event of this name is about, or null when it is not announced. */
export function projectRealtimeEventSubject(name: string): string | null {
    const family = name.slice(0, name.indexOf('.'))
    if (!Object.hasOwn(subjectOfFamily, family)) return null
    if (family === 'publisher' && !announcedPublisherEvents.has(name)) return null
    return subjectOfFamily[family]!
}
