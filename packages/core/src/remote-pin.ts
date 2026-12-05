export type RemotePinOutcome =
    | { readonly state: 'updated'; readonly pinned: boolean; readonly reference?: string | null }
    | {
          readonly state: 'failed' | 'uncertain'
          readonly code: string
          readonly message: string
          readonly pinned?: boolean
      }
