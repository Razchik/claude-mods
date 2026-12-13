export type CardPart = 'file' | 'connector'

/** The tool the hand-off came from: a Read, a Bash read (cat, grep, curl), a PowerShell read (safe mode, kept whole only), or a connector tool. */
export type CardTool = 'Read' | 'Bash' | 'PowerShell' | 'connector'

/** working: Haiku is reading. done: Claude got the notes. failed: the plain (or trimmed) result went on. kept: notes from earlier, no Haiku call. whole: a plan or task file read in full (safe mode), no Haiku call. */
export type CardPhase = 'working' | 'done' | 'failed' | 'kept' | 'whole'

/** One hand-off to Haiku, as the pane draws it. */
export type Card = {
  id: string
  /** The chat it belongs to; the pane draws only its own chat's cards. */
  session: string
  part: CardPart
  /** Missing on cards from before 2026-11-03: Read for file, connector for connector. */
  tool?: CardTool
  /** Short name: the file's name, or the connector tool's own name. */
  label: string
  /** Full file path, or the full connector tool name. */
  where: string
  /** Tokens Claude would have read, and what it read instead (null until known). */
  before: number
  after: number | null
  /** Haiku requests in all, and how many have answered so far. */
  requests: number
  answered: number
  /** List price of the Haiku requests; null when unknown. */
  usd: number | null
  startedAt: number
  endedAt: number
  phase: CardPhase
  /** The live or final state line in plain words. */
  state: string
  /** Exactly what Claude got. */
  notes: string
  /** The detail file, and the full result (the saved connector result, or the file itself). */
  detail: string | null
  full: string | null
}

declare module 'claude-code' {
  interface PluginState {
    'context-distiller': {
      cards: Card[]
      /** The one card whose notes are open, or ''. */
      open: string
      off: boolean
      /** The answer to "Distill big command output in this chat?": no, or the model picked. Unset until answered. */
      shell: 'no' | 'haiku' | 'sonnet' | ''
      /** The answer to "Distill big connector results in this chat?": yes or no. Empty or unset until answered (also after a mode change). */
      connector: 'yes' | 'no' | ''
    }
  }
}
