/** One step of the plan. `failed` is a step that went wrong: the band turns to its error state. */
export type StepStatus = 'pending' | 'in_progress' | 'completed' | 'failed'

/**
 * The plan as a whole (after plan-progress): at work, waiting on the person, stopped by an error,
 * or every step done. A failed step makes it `error`; a question to the person makes it `needs_input`.
 */
export type PlanState = 'running' | 'needs_input' | 'error' | 'done'

/** What the band draws: the chat's plan, and whether the band shows it now. */
export type BandPlan = {
  title: string
  steps: { text: string; status: StepStatus }[]
  state: PlanState
  /** One line for needs_input or error: the question, or the step that failed. Empty when none. */
  note: string
  /** False once a finished plan has held at 100% for 20 s, after ✕, or for an empty list. */
  shown: boolean
}

export type AgentStatus = 'running' | 'done' | 'failed'

/** One subagent run in the agents pane (after savvy-progress's AgentRun). */
export type AgentRun = {
  /** The id `agent.spawn` answered; tool calls and turns of its loop carry it. */
  id: string
  /** The agent type: general-purpose, Explore, savvy-careful, a plugin's agent. */
  type: string
  description: string
  /** The model id as the engine reports it ("claude-opus-5-5"); empty when not known yet. */
  model: string
  /** Effort the engine asked for on its last step; empty when not known. */
  effort: string
  status: AgentStatus
  startedAt: number
  /** Clock time it ended; 0 while running. */
  endedAt: number
  /** The live request's context fill, and the model's window. */
  contextTokens: number
  contextMax: number
  /** Tokens over all its requests, and their estimated cost in US dollars. */
  tokens: number
  costUsd: number
  /** Model requests seen; 0 means the turn's own sum is used at the end. */
  requests: number
  /** Tool calls made in all. */
  count: number
  /** The step in progress in plain words ("Reading research.md"); empty before the first tool call. */
  note: string
  /** Its latest steps in plain words, oldest first, the last STEP_KEEP kept. Absent in a run saved by 0.9 and older. */
  steps?: string[]
  /** 2 and up when a run with the same description ran before in this chat. */
  round: number
}

/** The pane's own buttons. */
export type PaneView = {
  isCompact: boolean
  isDoneCollapsed: boolean
  /** Ids of the runs whose full step list is open. Absent in a value saved by 0.9 and older. */
  open?: string[]
}

declare module 'claude-code' {
  interface PluginState {
    'task-progress': {
      agents: AgentRun[]
      /** Clock time of the last redraw while a subagent runs, for elapsed times. */
      now: number
      pane: PaneView
      /** True while switches.json turns the mod off. */
      off: boolean
      /** True while switches.json hides the band and the pane ("task-progress:hidden"). */
      hidden: boolean
      /** The plan the band draws; null before the first plan. */
      plan: BandPlan | null
    }
  }
}
