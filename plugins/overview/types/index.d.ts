/** One call a connector made in this chat. */
export type CallRow = {
  /** Humanised tool name: "search threads". */
  tool: string
  /** The main argument, short: a query, an id, a file name. */
  summary: string
  /** Milliseconds since the epoch; 0 when unknown. */
  at: number
  /** True for a CLI call made through Bash. */
  cli: boolean
}

/** One connector, with every call it made. */
export type ConnectorRow = {
  /** Logo key and press address: "gmail", "fireflies". */
  key: string
  name: string
  count: number
  /** Order of last use: higher is newer. */
  seq: number
  /** Used through a CLI in Bash. */
  cli: boolean
  /** Used through an MCP tool. */
  mcp: boolean
  /** Newest last; capped. */
  calls: CallRow[]
}

/** One skill, with how many times this chat used it. */
export type SkillRow = {
  name: string
  count: number
  seq: number
  /** Loaded at start through a memory file (CLAUDE.md import). */
  always: boolean
}

/** One file in the chat's context. */
export type FileRow = {
  /** Absolute path. */
  path: string
  /** True for a memory file the chat loaded at start (CLAUDE.md, AGENTS.md, MEMORY.md). */
  auto: boolean
  seq: number
}

export type Inventory = {
  connectors: ConnectorRow[]
  files: FileRow[]
  skills: SkillRow[]
}

/** One step of this chat's to-do list. */
export type PlanStep = {
  text: string
  status: 'pending' | 'in_progress' | 'completed' | 'failed'
  /** TodoWrite's present-tense form, shown while the step is in progress. */
  active?: string
  /** TaskCreate's id, so TaskUpdate finds the step. */
  id?: string
}

/** The to-do list: from the shared plan file, or from Claude's own plan tool calls. Newest wins. */
export type Plan = {
  title: string
  steps: PlanStep[]
  /** Milliseconds since the epoch of the last change; 0 for none. */
  updatedAt: number
}

/** One step of the plan. `failed` is a step that went wrong: the bar turns to its error state. */
export type StepStatus = 'pending' | 'in_progress' | 'completed' | 'failed'

/**
 * The plan as a whole: at work, waiting on the person, stopped by an error, or every step done.
 * A failed step makes it `error`; a question to the person makes it `needs_input`.
 */
export type PlanState = 'running' | 'needs_input' | 'error' | 'done'

/** What the bar above the prompt draws: the chat's plan, and whether the bar shows it now. */
export type BandPlan = {
  title: string
  steps: { text: string; status: StepStatus }[]
  state: PlanState
  /** One line for needs_input or error: the question, or the step that failed. Empty when none. */
  note: string
  /** False once a finished plan has held at 100% for 20 s, after the bar's X, or for an empty list. */
  shown: boolean
}

/** The bar's own state, beside the plan: how the plan stands and whether the bar shows it. */
export type BandState = {
  state: PlanState
  note: string
  shown: boolean
}

/** The subagents of this chat, as far as the bar needs: how many there were, and how many still run. */
export type CrewState = {
  total: number
  running: number
  /** True when the Subagents mod is loaded and on, so a button can open its pane. */
  canOpen: boolean
}

declare module 'claude-code' {
  interface PluginState {
    'overview': {
      inv: Inventory
      /** The to-do list shown at the top of the pane. */
      plan: Plan
      /** Key of the connector whose call list is open; '' for none. */
      open: string
      /** True when switches.json turns the mod off. */
      off: boolean
      /** True while switches.json hides the pane and the bar ("overview:hidden"). */
      hidden: boolean
      /** How the plan stands and whether the bar above the prompt shows it. */
      band: BandState
      /** The subagents of this chat, for the bar's crew button and its working state. */
      crew: CrewState
      /** Sections the person closed with the header arrow: todo, connectors, files, skills. */
      folded: string[]
      /** First context file row shown in the 10-row window. */
      fileTop: number
    }
  }
}
