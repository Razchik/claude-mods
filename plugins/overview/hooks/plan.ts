import type { PlanState, StepStatus } from '../types'

// The plan's pure half for the bar above the prompt: the plan's state, and the short system-prompt
// section that carries an open plan over a compaction or a /clear. The steps themselves are read
// from the list tools' calls in register.tsx, the same way for the pane's To-do list and the bar.
// `signatureOf` and `sectionText` are adapted from plan-steps (partalemre/MODZ, MIT; see LICENSE).

export const STATUSES: readonly StepStatus[] = ['pending', 'in_progress', 'completed', 'failed']

export const isStatus = (v: unknown): v is StepStatus => typeof v === 'string' && (STATUSES as readonly string[]).includes(v)

export const oneLine = (t: string) => t.replace(/\s+/g, ' ').trim()
export const cut = (t: string, n: number) => (n <= 0 ? '' : t.length > n ? `${t.slice(0, Math.max(0, n - 1))}…` : t)

export const doneCount = (steps: readonly { status: StepStatus }[]) => steps.filter(st => st.status === 'completed').length

export const isAllDone = (steps: readonly { status: StepStatus }[]) => steps.length > 0 && steps.every(st => st.status === 'completed')

/** Open: there is a step left to do. A failed step is open until it is done or dropped. */
export const isOpen = (steps: readonly { status: StepStatus }[]) => steps.some(st => st.status !== 'completed')

/** Done beats everything; a failed step is an error; a question waiting on the person is needs_input. */
export function stateOf(steps: readonly { status: StepStatus }[], isAsking: boolean): PlanState {
  if (isAllDone(steps)) return 'done'
  if (steps.some(st => st.status === 'failed')) return 'error'
  if (isAsking) return 'needs_input'
  return 'running'
}

// ---------- Carrying an open plan over a compaction or a /clear (after plan-steps) ----------

export type CarryCause = 'compact' | 'clear'

const SECTION_MAX = 600
const STEP_TEXT_MAX = 80
const LEAD: Record<CarryCause, string> = {
  compact: 'The conversation was just compacted, so the plan it was following is no longer in view.',
  clear: 'The conversation was cleared while its plan was still open.',
}
const TAIL = 'Pick up from the first open step unless the person asks for something else, and keep the task list current.'

/** Names a plan by its step texts (FNV-1a), so the same plan with new statuses is the same plan. */
export function signatureOf(steps: readonly { text: string }[]): string {
  let hash = 0x811c9dc5
  for (const ch of steps.map(st => st.text.trim().toLowerCase()).join('\n')) {
    hash = Math.imul(hash ^ (ch.codePointAt(0) ?? 0), 0x01000193) >>> 0
  }
  return hash.toString(16)
}

const stepLine = (st: { text: string; status: StepStatus }) =>
  `\n- ${cut(st.text, STEP_TEXT_MAX)}${st.status === 'in_progress' ? ' (in progress)' : st.status === 'failed' ? ' (failed)' : ''}`

/** At most SECTION_MAX characters: the cause, the plan's count, as many open steps as fit, then the ask. */
export function sectionText(plan: { title: string; steps: readonly { text: string; status: StepStatus }[] }, cause: CarryCause): string {
  const open = plan.steps.filter(st => st.status !== 'completed')
  const head = `${LEAD[cause]}\nPlan: ${plan.title}, ${doneCount(plan.steps)} of ${plan.steps.length} steps done. Open steps:`
  const tail = `\n${TAIL}`
  let lines = ''
  for (let i = 0; i < open.length; i += 1) {
    const line = stepLine(open[i]!)
    const more = i + 1 < open.length ? `\n- and ${open.length - i - 1} more` : ''
    if ((head + lines + line + more + tail).length > SECTION_MAX) {
      lines += `\n- and ${open.length - i} more`
      break
    }
    lines += line
  }
  return head + lines + tail
}
