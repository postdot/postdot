/**
 * Project sources: external and local knowledge attached to a project so the
 * Assistant and bots can search and read them without manual copy-paste.
 *
 * All per-source and per-project ceilings live in `projectSourceLimits` so a
 * later settings screen can override them from one place.
 */

export const projectSourceKinds = ['site', 'page', 'repository', 'file', 'note'] as const
export type ProjectSourceKind = (typeof projectSourceKinds)[number]

/** What is connected to a project to be read there, by the name people know. */
export const projectServiceNames = {
    github: 'GitHub',
    notion: 'Notion',
    slack: 'Slack',
    'google-drive': 'Google Drive',
} as const
export type ProjectServiceId = keyof typeof projectServiceNames

export const isProjectServiceId = (value: unknown): value is ProjectServiceId =>
    typeof value === 'string' && Object.hasOwn(projectServiceNames, value)

/**
 * The service a card of a conversation connects, to read from it. Slack is also a network to
 * publish on: its card to read has a name of its own, and "slack" alone is an account.
 */
export const serviceOfCard = (what: string): ProjectServiceId | undefined =>
    what === 'slack-read'
        ? 'slack'
        : what !== 'slack' && isProjectServiceId(what)
          ? what
          : undefined

/** The service a source is read through, once it has a connection. */
export const serviceOfSource = ({
    kind,
    address,
}: {
    readonly kind: string
    readonly address?: string | null
}): ProjectServiceId =>
    kind !== 'page'
        ? 'github'
        : address?.startsWith('https://drive.google.com/') === true
          ? 'google-drive'
          : address?.startsWith('https://app.slack.com/client/') ||
              /^https:\/\/[a-z0-9-]+\.slack\.com\/archives\//iu.test(address ?? '')
            ? 'slack'
            : 'notion'

export const projectSourceStates = ['reading', 'ready', 'partly_read', 'failed'] as const
export type ProjectSourceState = (typeof projectSourceStates)[number]

/** Why a source could not be read, or not whole. Screens say it in the language of the person. */
export const projectSourceProblems = [
    /** Nobody answers there, or not in time. */
    'unreachable',
    /** The page is not there. */
    'missing',
    /** The repository is not there, or it is private. */
    'repository_missing',
    /** The site does not let Postdot read it. */
    'refused',
    /** It is not text. */
    'unsupported',
    'too_large',
    /** The address is not public. */
    'blocked',
    'file_missing',
    'unreadable',
    /** There is nothing to read there. */
    'empty',
    /** A PDF without text: a scan or images only. */
    'no_text',
    /** Read in part: the source is too large. */
    'partial',
    /** Read in part: the sources of the project reached their limit. */
    'partial_project',
    'unknown',
] as const
export type ProjectSourceProblem = (typeof projectSourceProblems)[number]

/** Where the issues of a repository are kept. Anybody may write them. */
export const sourceIssuesPath = '_issues.md'
export const sourceReleasesPath = '_releases.md'

/** How long a removed source can be taken back. Nobody reads it meanwhile. */
export const sourceRemovalGraceMs = 10 * 60_000

export interface ProjectSourceLimits {
    /** Maximum sources attached to one project. */
    readonly maxSourcesPerProject: number
    /** Maximum documents stored for a single source (site or repository). */
    readonly maxDocumentsPerSource: number
    /** Maximum documents stored across all sources of one project. */
    readonly maxDocumentsPerProject: number
    /** Maximum characters stored for one document copy. */
    readonly maxCharsPerDocument: number
    /** Maximum total characters stored for one source. */
    readonly maxCharsPerSource: number
    /** Maximum total characters stored across all sources of one project. */
    readonly maxCharsPerProject: number
    /** Maximum compressed archive download size in bytes (e.g. GitHub/GitLab tarball). */
    readonly maxArchiveDownloadBytes: number
    /** Maximum uncompressed bytes read from an archive stream. */
    readonly maxArchiveExtractedBytes: number
    /** Maximum entries inspected in one archive stream. */
    readonly maxArchiveEntries: number
    /** Maximum uncompressed bytes for a single archive entry. */
    readonly maxArchiveEntryBytes: number
    /** Maximum media-library file size in bytes for `file` sources. */
    readonly maxFileBytes: number
    /** Maximum characters for a `note` source. */
    readonly maxNoteChars: number
    /** Maximum HTTP response body bytes for a single web page or metadata request. */
    readonly maxPageResponseBytes: number
    /** Maximum HTTP redirects followed per request. */
    readonly maxRedirects: number
    /** Per-request network timeout in milliseconds. */
    readonly requestTimeoutMs: number
    /** Total wall-clock time budget for refreshing one source, in milliseconds. */
    readonly sourceRefreshTimeoutMs: number
    /** Default interval between automatic refreshes, in milliseconds. */
    readonly defaultRefreshIntervalMs: number
    /** Lease duration while a source is in `reading` state before a crashed run is retried. */
    readonly readingLeaseMs: number
    /** Base backoff after a refresh failure, in milliseconds. */
    readonly baseBackoffMs: number
    /** Maximum backoff after repeated refresh failures, in milliseconds. */
    readonly maxBackoffMs: number
    /** Maximum BFS crawl depth when a site has neither llms.txt nor sitemap.xml. */
    readonly maxCrawlDepth: number
    /** Maximum open issues fetched for a public repository. */
    readonly maxRepoIssues: number
    /** Maximum releases fetched for a public repository. */
    readonly maxRepoReleases: number
    /** Maximum length of a plain failure reason stored on a source. */
    readonly maxFailureReasonLength: number
}

export const projectSourceLimits: ProjectSourceLimits = {
    maxSourcesPerProject: 25,
    maxDocumentsPerSource: 200,
    maxDocumentsPerProject: 1_000,
    maxCharsPerDocument: 40_000,
    maxCharsPerSource: 1_500_000,
    maxCharsPerProject: 5_000_000,
    maxArchiveDownloadBytes: 25 * 1024 * 1024,
    maxArchiveExtractedBytes: 50 * 1024 * 1024,
    maxArchiveEntries: 10_000,
    maxArchiveEntryBytes: 2 * 1024 * 1024,
    maxFileBytes: 50 * 1024 * 1024,
    maxNoteChars: 100_000,
    maxPageResponseBytes: 2 * 1024 * 1024,
    maxRedirects: 5,
    requestTimeoutMs: 15_000,
    sourceRefreshTimeoutMs: 90_000,
    defaultRefreshIntervalMs: 24 * 60 * 60 * 1000,
    readingLeaseMs: 5 * 60 * 1000,
    baseBackoffMs: 15 * 60 * 1000,
    maxBackoffMs: 24 * 60 * 60 * 1000,
    maxCrawlDepth: 3,
    maxRepoIssues: 50,
    maxRepoReleases: 20,
    maxFailureReasonLength: 300,
}

/**
 * Maximum bytes for a file sent as base64 in one request. The request body is
 * not the place for a whole book: library and Drive files may be far larger.
 */
export const maxPastedFileBytes = 10 * 1024 * 1024

export interface ProjectSource {
    readonly id: string
    readonly projectId: string
    readonly kind: ProjectSourceKind
    readonly name: string
    /** The name came from the source itself, and nobody chose it. */
    readonly autoNamed: boolean
    /** Public HTTPS address for `site`, `page`, and `repository`; null for `file` and `note`. */
    readonly address: string | null
    /** Media library asset id for `file` sources; null otherwise. */
    readonly mediaAssetId: string | null
    /** Project service connection for a private reading copy. */
    readonly credentialId: string | null
    readonly state: ProjectSourceState
    readonly failureReason: string | null
    readonly problem: ProjectSourceProblem | null
    /** When somebody said that everything in it is theirs; null when nobody did (ADR-119). */
    readonly oursAt: number | null
    /** Where it was really read, as `sourcePlace` names it; its address says so until then. */
    readonly readFrom: string | null
    readonly etag: string | null
    readonly lastModified: string | null
    readonly lastReadAt: number | null
    readonly nextRefreshAt: number | null
    readonly consecutiveFailures: number
    readonly documentCount: number
    readonly totalBytes: number
    readonly createdByActorId: string
    readonly createdAt: number
    readonly updatedAt: number
}

export interface ProjectSourceDocument {
    readonly id: string
    readonly projectId: string
    readonly sourceId: string
    readonly path: string
    readonly address: string
    readonly title: string
    readonly body: string
    readonly charCount: number
    readonly byteSize: number
    readonly etag: string | null
    readonly lastModified: string | null
    readonly contentHash: string
    readonly updatedAt: number
}

export interface ProjectSourceSearchHit {
    readonly documentId: string
    readonly sourceId: string
    readonly sourceName: string
    readonly sourceKind: ProjectSourceKind
    readonly path: string
    readonly address: string
    readonly title: string
    readonly excerpt: string
    /** 0-based character offset in the document body where the matched passage starts. */
    readonly offset: number
    /** 1-based line number in the document body where the matched passage starts. */
    readonly line: number
    /** 1-based page number when the source document has page markers (e.g. a PDF). */
    readonly page?: number
    /** The passage and the page it was cut from, to find it again. */
    readonly length: number
    readonly contentHash: string
    readonly private?: boolean
    readonly place: string
}

export interface ProjectSourceReadResult {
    readonly documentId: string
    readonly sourceId: string
    readonly sourceName: string
    readonly path: string
    readonly address: string
    readonly title: string
    readonly text: string
    readonly offset: number
    readonly line: number
    /** 1-based page number when the source document has page markers (e.g. a PDF). */
    readonly page?: number
    readonly totalChars: number
    readonly truncated: boolean
    readonly contentHash: string
    readonly private?: boolean
    readonly place: string
}

/** Something a conversation read in a source, kept as a reference: the words stay in the source. */
export interface SourceRead {
    readonly private?: boolean
    readonly projectId: string
    readonly sourceId: string
    /** The place of the source when it was read; without it, nobody can say whose words they are. */
    readonly place?: string
    /** Empty for words that came from the place, and not from its reading copy. */
    readonly documentId: string
    /** Issues of a repository: written by anybody, whoever owns the rest. */
    readonly issues: boolean
    readonly offset: number
    readonly length: number
    /** 1-based page number when the read came from a paginated source (e.g. a PDF). */
    readonly page?: number
    /** The page as it was read. */
    readonly hash: string
    /** It was opened, and not only found by a search. */
    readonly opened: boolean
}

const pageMarkerPattern = /<!-- page (\d+) -->/g
const pageMarkerLinePattern = /<!-- page \d+ -->\n?/g
const singlePagePathPattern = /#pages-0*(\d+)$/
const pdfPathPattern = /\.pdf(?:#|$)/i

/** Removes internal PDF page markers before showing text to a person or model. */
export function stripSourcePageMarkers(text: string): string {
    return text.replace(pageMarkerLinePattern, '')
}

/**
 * Resolves the 1-based page number at `offset` within a PDF source document body.
 * Reads `<!-- page N -->` markers emitted during PDF extraction, falling back
 * only to single-page `#pages-NNNN` paths for already-indexed PDFs.
 */
export function sourcePageAtOffset(
    body: string,
    offset: number,
    path?: string
): number | undefined {
    if (path !== undefined && !pdfPathPattern.test(path)) return undefined
    const target = Math.max(0, offset)
    let page: number | undefined
    pageMarkerPattern.lastIndex = 0
    for (
        let match = pageMarkerPattern.exec(body);
        match !== null;
        match = pageMarkerPattern.exec(body)
    ) {
        if (match.index > target) break
        const parsed = Number.parseInt(match[1]!, 10)
        if (Number.isInteger(parsed) && parsed >= 1) page = parsed
    }
    if (page !== undefined) return page
    if (path !== undefined) {
        const match = singlePagePathPattern.exec(path)
        if (match !== null) {
            const parsed = Number.parseInt(match[1]!, 10)
            if (Number.isInteger(parsed) && parsed >= 1) return parsed
        }
    }
    return undefined
}
