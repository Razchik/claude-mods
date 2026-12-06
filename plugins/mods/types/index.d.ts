/** A short line under the list after a press: "Cache Manager is off in every chat." */
export type Note = string

/** '1' while the pane shows the command list (/mods help), else ''. */
export type Help = string

declare module 'claude-code' {
  interface PluginState {
    mods: { note: Note; help: Help }
  }
}
