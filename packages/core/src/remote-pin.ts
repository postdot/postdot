export type RemotePinOutcome =
    | { readonly state: 'updated'; readonly pinned: boolean }
    | {
          readonly state: 'failed' | 'uncertain'
          readonly code: string
          readonly message: string
          readonly pinned?: boolean
      }
