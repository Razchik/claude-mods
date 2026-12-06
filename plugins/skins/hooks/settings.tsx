import type { ElementTable, RenderElement } from 'claude-code'

import type { SkinSlot } from '../types'
import type { ToggleWord } from './command'
import { SLOTS } from './custom'
import type { Table } from './markdown'
import { colourOf } from './skin'
import { footerRow, groupRow, promptRow, tableRows, toolRow } from './rows'
import type { Look } from './rows'

export type PaneUi = Pick<ElementTable<'terminal' | 'desktop'>, 'Box' | 'Text' | 'Markdown' | 'Button' | 'Input' | 'Select'>

export type SettingsModel = {
  names: readonly string[]
  editing: SkinSlot
  width: number
}

export type SettingsActions = {
  pick: (name: string) => void
  toggle: (word: ToggleWord) => void
  calm: () => void
  tables: () => void
  icons: () => void
  prompt: () => void
  words: () => void
  code: () => void
  edit: (slot: SkinSlot) => void
  paint: (hex: string) => void
}

const SAMPLE: Table = {
  kind: 'table',
  header: ['Route', 'Limit', 'Window'],
  align: ['left', 'right', 'left'],
  rows: [
    ['/chat', '60', '1 min'],
    ['/upload', '10', '1 min'],
    ['/search', '120', '1 min'],
  ],
}

const done = { isRunning: false, isErrored: false, isInterrupted: false }

// A turn as the skin would draw it, built from the same rows the transcript uses.
function preview(look: Look, width: number) {
  const { Box } = look.ui
  const word = look.skin.done[0] ?? 'Done'

  return (
    <Box flexDirection="column" borderStyle="round" borderColor={look.skin.palette.muted} paddingX={1}>
      {promptRow(look, 'add rate limiting to the hub api')}
      {toolRow(look, { tool: 'Bash', input: {}, ...done }, 'run', 'pnpm test --filter hub', { ms: 2140 })}
      {toolRow(look, { tool: 'Edit', input: {}, ...done }, 'write', 'apps/hub/src/server.ts', {
        ms: 380,
        added: 18,
        removed: 3,
      })}
      {groupRow(look, [
        { tool: 'Read', input: {}, ...done },
        { tool: 'Read', input: {}, ...done },
        { tool: 'Grep', input: {}, ...done },
      ])}
      {tableRows(look, SAMPLE, Math.max(20, width - 4))}
      {footerRow(look, word, 41_000, { tools: 6, added: 18, removed: 3 })}
    </Box>
  )
}

// Width of the label column, so every row's choices line up.
const LABEL = 10

const mark = (on: boolean): string => (on ? '●' : '○')

export function settingsPane(look: Look, ui: PaneUi, model: SettingsModel, actions: SettingsActions) {
  const { Box, Text, Button, Input, Select } = ui
  const { palette } = look.skin
  const { prefs } = look
  const toggle = (word: ToggleWord, hotkey: string, on: boolean) => (
    <Button
      key={`toggle-${word}`}
      label={`${word} ${mark(on)}`}
      hotkey={hotkey}
      plain
      dimColor={!on}
      onPress={() => actions.toggle(word)}
    />
  )

  const cycle = (key: string, word: string, value: string, hotkey: string, onPress: () => void, dim = false) => (
    <Button key={key} label={`${word} ${value}`} hotkey={hotkey} plain dimColor={dim} onPress={onPress} />
  )
  // One labelled row: the label in a fixed column, the choices wrapping beside it.
  const group = (label: string, ...items: RenderElement[]) => (
    <Box key={label} flexDirection="row" columnGap={2}>
      <Box width={LABEL}>
        <Text color={palette.muted}>{label}</Text>
      </Box>
      <Box flexDirection="row" flexWrap="wrap" columnGap={2} flexShrink={1}>
        {items}
      </Box>
    </Box>
  )
  const rule = <Text color={palette.muted}>{'─'.repeat(Math.max(10, Math.min(model.width - 2, 72)))}</Text>

  return (
    <Box flexDirection="column" rowGap={1}>
      {group(
        'Skin',
        ...model.names.map((name, i) => (
          <Button
            key={`skin-${name}`}
            label={name === prefs.skin ? `${name} ●` : name}
            plain
            dimColor={name !== prefs.skin}
            onPress={() => actions.pick(name)}
            {...(i < 9 ? { hotkey: String(i + 1) } : {})}
          />
        )),
      )}

      {preview(look, model.width)}

      {rule}

      {group(
        'Messages',
        toggle('rail', 'r', prefs.rail),
        cycle('tables', 'tables', prefs.tables, 't', actions.tables, prefs.tables === 'off'),
        toggle('markdown', 'm', prefs.markdown),
        toggle('highlight', 'y', prefs.highlight),
        toggle('charts', 'g', prefs.charts),
        toggle('math', 'x', prefs.math),
        toggle('links', 'l', prefs.links),
        toggle('copy', 'p', prefs.copy),
      )}
      {group(
        'Tools',
        toggle('commands', 'o', prefs.commands),
        toggle('shell', 'h', prefs.shell),
        toggle('clip', 'c', prefs.clipOutput),
        toggle('fold', 'f', prefs.fold),
        toggle('expand', 'd', prefs.expand),
      )}
      {group(
        'Chrome',
        toggle('band', 'b', prefs.band),
        toggle('compact', 'u', prefs.compact),
        toggle('countdown', 'w', prefs.countdown),
        toggle('hints', 'n', prefs.hints),
      )}
      {group(
        'Motion',
        toggle('shimmer', 's', prefs.shimmer),
        toggle('quiet', 'q', prefs.quiet),
        <Button key="calm" label={`calm ${mark(prefs.calm !== null)}`} hotkey="k" plain dimColor={prefs.calm === null} onPress={() => actions.calm()} />,
      )}
      {group(
        'Style',
        cycle('icons', 'icons', prefs.icons, 'i', actions.icons),
        cycle('prompt', 'prompt', prefs.prompt, 'a', actions.prompt),
        cycle('words', 'words', prefs.words, 'e', actions.words),
        cycle('code', 'code', prefs.code, 'j', actions.code),
      )}

      {rule}

      <Box flexDirection="column" rowGap={1}>
        {group(
          'Colours',
          ...SLOTS.map(slot => (
            <Text key={slot}>
              <Text backgroundColor={colourOf(palette, slot)}>{'  '}</Text>
              <Text color={slot === model.editing ? palette.fg : palette.muted} bold={slot === model.editing}>
                {` ${slot}`}
              </Text>
            </Text>
          )),
        )}
        <Box flexDirection="row" columnGap={2}>
          <Box width={LABEL} />
          <Select
            key="slot"
            label="Edit"
            value={model.editing}
            options={SLOTS.map(slot => ({ value: slot, label: slot }))}
            onSelect={(value: string) => actions.edit(value as SkinSlot)}
          />
          <Input
            key="hex"
            label={colourOf(palette, model.editing)}
            placeholder="#rrggbb"
            value=""
            submitLabel="paint"
            onSubmit={(value: string) => actions.paint(value.trim())}
          />
        </Box>
      </Box>

      <Text color={palette.muted}>
        Or ask Claude: <Text color={palette.fg}>“make me a skin that feels like a sunset”</Text>. Esc closes.
      </Text>
    </Box>
  )
}
