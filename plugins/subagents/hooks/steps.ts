import { connectorName, splitTool } from './connectors'
import { cut, oneLine } from './plan'

// A subagent's tool call in plain words for its row in the agents pane: "Reading research.md",
// "Gmail: search threads", "Running: List the temp folder".

function toolWords(tool: string, connector: string) {
  const words = tool
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .split(/[-_\s]+/)
    .filter(Boolean)
    .map(w => w.toLowerCase())
  // "slack_search_public" from Slack reads "Slack: search public".
  if (words.length > 1 && words[0] === connector.split(' ')[0]!.toLowerCase()) words.shift()
  return words.join(' ')
}

/** How many steps of a run the pane keeps for its "All N steps" list. */
export const STEP_KEEP = 60

const base = (p: string) => p.split(/[\\/]/).filter(Boolean).pop() ?? p

export function liveWords(tool: string, args: Record<string, unknown>): string {
  const s = (k: string) => (typeof args[k] === 'string' ? oneLine(args[k] as string) : '')
  const file = (verb: string, key = 'file_path') => `${verb} ${base(s(key)) || 'a file'}`
  if (tool.startsWith('mcp__')) {
    const { server, name: toolName } = splitTool(tool)
    const name = connectorName(server, toolName)
    return `${name}: ${toolWords(toolName.replace(/__/g, '_'), name)}`
  }
  switch (tool) {
    case 'Read':
      return file('Reading')
    case 'Write':
      return file('Writing')
    case 'Edit':
    case 'MultiEdit':
      return file('Editing')
    case 'NotebookEdit':
      return file('Editing', 'notebook_path')
    case 'Grep':
    case 'Glob':
      return s('pattern') ? `Searching files for "${cut(s('pattern'), 40)}"` : 'Searching files'
    // A command reads the same whichever shell runs it.
    case 'Bash':
    case 'PowerShell':
      return `Running: ${s('description') || cut(s('command'), 80) || 'a command'}`
    case 'WebSearch':
      return `Searching the web: ${s('query')}`
    case 'WebFetch': {
      let host = 'a web page'
      try {
        host = new URL(s('url')).host
      } catch {
        // Not a URL: keep the plain words.
      }
      return `Opening ${host}`
    }
    case 'Skill':
      return `Using the ${s('skill') || 'a'} skill`
    case 'Agent':
    case 'Task':
      return s('description') ? `Starting a subagent: ${s('description')}` : 'Starting a subagent'
    case 'SendMessage':
      return 'Sending a message'
    case 'TodoWrite':
      return 'Updating its to-do list'
    case 'ToolSearch':
      return 'Loading tools'
    default:
      return `Using ${tool}`
  }
}
