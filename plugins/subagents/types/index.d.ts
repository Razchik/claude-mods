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
    'subagents': {
      agents: AgentRun[]
      /** Clock time of the last redraw while a subagent runs, for elapsed times. */
      now: number
      pane: PaneView
      /** True while switches.json turns the mod off. */
      off: boolean
      /** True while switches.json hides the pane ("subagents:hidden"). */
      hidden: boolean
    }
  }
}
