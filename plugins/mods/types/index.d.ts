/** A short line under the list after a press: "Cache Manager is off in every chat." */
export type Note = string

declare module 'claude-code' {
  interface PluginState {
    mods: { note: Note }
  }
}
