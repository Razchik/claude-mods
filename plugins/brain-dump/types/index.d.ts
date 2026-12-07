export type BrainDumpState = {
  /** False after /brain-dump turns the mod off. Mirrors the store. */
  enabled: boolean
}

declare module 'claude-code' {
  interface PluginState {
    "brain-dump": { enabled: boolean }
  }
}
