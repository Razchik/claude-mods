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
  more: boolean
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
  more: () => void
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

// One plain-words line per switch; the pane prints them under each group.
const HINTS: Record<string, string> = {
  rail: 'bar beside replies',
  tables: 'how tables are drawn',
  markdown: 'redraw headings and lists',
  highlight: 'colour code blocks',
  charts: 'draw chart blocks as art',
  math: 'draw formulas as symbols',
  links: 'underline links',
  copy: 'Copy button on blocks',
  commands: 'card for slash-command output',
  shell: 'card for shell output',
  clip: 'cut very long output',
  fold: 'fold long output shut',
  expand: 'open folded output on demand',
  band: 'usage meters at the top',
  compact: 'tighter tool rows',
  countdown: 'time left on limits',
  hints: 'key hints under the prompt',
  shimmer: 'glow on the working word',
  quiet: 'no spinner motion',
  calm: 'turn motion down everywhere',
  icons: 'unicode or plain ascii icons',
  prompt: 'where the prompt outline sits',
  words: 'skin or Claude’s own done words',
  code: 'inline code in skin or accent colour',
}

export function settingsPane(look: Look, ui: PaneUi, model: SettingsModel, actions: SettingsActions) {
  const { Box, Text, Button, Input, Select } = ui
  const { palette } = look.skin
  const { prefs } = look
  // A switch is its button plus its hint, so the legend can be printed under the row.
  type Item = { el: RenderElement; word: string }
  const toggle = (word: ToggleWord, hotkey: string, on: boolean): Item => ({
    word,
    el: (
      <Button
        key={`toggle-${word}`}
        label={`${word} ${mark(on)}`}
        hotkey={hotkey}
        plain
        dimColor={!on}
        onPress={() => actions.toggle(word)}
      />
    ),
  })

  const cycle = (key: string, word: string, value: string, hotkey: string, onPress: () => void, dim = false): Item => ({
    word,
    el: <Button key={key} label={`${word} ${value}`} hotkey={hotkey} plain dimColor={dim} onPress={onPress} />,
  })
  const calm: Item = {
    word: 'calm',
    el: (
      <Button key="calm" label={`calm ${mark(prefs.calm !== null)}`} hotkey="k" plain dimColor={prefs.calm === null} onPress={() => actions.calm()} />
    ),
  }
  // One labelled row: the label in a fixed column, top-aligned with the first line of choices.
  const row = (label: string, ...items: RenderElement[]) => (
    <Box key={label} flexDirection="row" columnGap={2} alignItems="flex-start">
      <Box width={LABEL} flexShrink={0}>
        <Text color={palette.muted}>{label}</Text>
      </Box>
      <Box flexDirection="row" flexWrap="wrap" columnGap={2} flexShrink={1}>
        {items}
      </Box>
    </Box>
  )
  // A group: its row, then the plain-words legend in the same column.
  const group = (label: string, ...items: Item[]) => (
    <Box key={label} flexDirection="column">
      {row(label, ...items.map(i => i.el))}
      <Box flexDirection="row" columnGap={2} alignItems="flex-start">
        <Box width={LABEL} flexShrink={0} />
        <Box flexShrink={1}>
          <Text color={palette.muted} dimColor>
            {items.map(i => `${i.word}: ${HINTS[i.word] ?? ''}`).join(' · ')}
          </Text>
        </Box>
      </Box>
    </Box>
  )
  const more = model.more

  return (
    <Box flexDirection="column" rowGap={1}>
      {row(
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

      {group(
        'Messages',
        toggle('rail', 'r', prefs.rail),
        cycle('tables', 'tables', prefs.tables, 't', actions.tables, prefs.tables === 'off'),
        toggle('markdown', 'm', prefs.markdown),
        toggle('highlight', 'y', prefs.highlight),
      )}
      {group('Tools', toggle('commands', 'o', prefs.commands), toggle('shell', 'h', prefs.shell))}
      {group('Chrome', toggle('band', 'b', prefs.band), toggle('compact', 'u', prefs.compact))}
      {group('Style', cycle('icons', 'icons', prefs.icons, 'i', actions.icons), cycle('prompt', 'prompt', prefs.prompt, 'a', actions.prompt))}

      {row(
        'More',
        <Button
          key="more"
          label={more ? 'fewer switches ▾' : 'more switches ▸'}
          hotkey="z"
          plain
          dimColor={!more}
          onPress={() => actions.more()}
        />,
      )}
      {more ? (
        <Box flexDirection="column" rowGap={1}>
          {group('Messages', toggle('charts', 'g', prefs.charts), toggle('math', 'x', prefs.math), toggle('links', 'l', prefs.links), toggle('copy', 'p', prefs.copy))}
          {group('Tools', toggle('clip', 'c', prefs.clipOutput), toggle('fold', 'f', prefs.fold), toggle('expand', 'd', prefs.expand))}
          {group('Chrome', toggle('countdown', 'w', prefs.countdown), toggle('hints', 'n', prefs.hints))}
          {group('Motion', toggle('shimmer', 's', prefs.shimmer), toggle('quiet', 'q', prefs.quiet), calm)}
          {group('Style', cycle('words', 'words', prefs.words, 'e', actions.words), cycle('code', 'code', prefs.code, 'j', actions.code))}
        </Box>
      ) : null}

      <Box flexDirection="column" rowGap={1}>
        {row(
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
        <Box flexDirection="row" columnGap={2} alignItems="flex-start">
          <Box width={LABEL} flexShrink={0} />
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
