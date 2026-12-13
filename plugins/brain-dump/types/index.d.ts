export type BrainDumpState = {
  /** False while the mod is switched off. Mirrors switches.json. */
  enabled: boolean
}

declare module 'claude-code' {
  interface PluginState {
    "brain-dump": { enabled: boolean }
  }
}
