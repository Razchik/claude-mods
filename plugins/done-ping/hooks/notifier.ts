import type { Ping } from './ping'

// How a sound setting plays: a macOS system sound by name, a file through afplay, or none.
export type Sound = { kind: 'name'; name: string } | { kind: 'file'; path: string } | { kind: 'none' }

const SYSTEM_SOUNDS = /^\/System\/Library\/Sounds\/([A-Za-z]+)\.aiff$/
const SILENT = ['', 'none', 'off', 'yok', 'sessiz']

export const NOTIFIER_PATHS = ['/opt/homebrew/bin/terminal-notifier', '/usr/local/bin/terminal-notifier']

export function soundOf(setting: string): Sound {
  const text = setting.trim()
  if (SILENT.includes(text.toLowerCase())) return { kind: 'none' }
  const system = SYSTEM_SOUNDS.exec(text)
  if (system?.[1] !== undefined) return { kind: 'name', name: system[1] }
  if (text.includes('/') || text.includes('\\') || /^[a-z]:/i.test(text)) return { kind: 'file', path: text }

  return { kind: 'name', name: text }
}

// The text travels as argv items, never spliced into the script, so quotes in it cannot break out.
export function osascriptArgv(ping: Ping, sound: Sound): string[] {
  const withSound = sound.kind === 'name' ? ' sound name (item 4 of argv)' : ''
  const script = `display notification (item 1 of argv) with title (item 2 of argv) subtitle (item 3 of argv)${withSound}`
  const argv = ['osascript', '-e', 'on run argv', '-e', script, '-e', 'end run', ping.body, ping.title, ping.subtitle]

  return sound.kind === 'name' ? [...argv, sound.name] : argv
}

// terminal-notifier draws the host app's icon (`-sender`) and replaces the project's previous banner (`-group`).
export function terminalNotifierArgv(spec: { path: string; ping: Ping; sound: Sound; sender: string | null }): string[] {
  const { ping, sound, sender } = spec
  const argv = [spec.path, '-title', ping.title, '-subtitle', ping.subtitle, '-message', ping.body, '-group', `done-ping:${ping.project}`]
  if (sender !== null) argv.push('-sender', sender, '-activate', sender)
  if (sound.kind === 'name') argv.push('-sound', sound.name)

  return argv
}

export function afplayArgv(sound: Sound): string[] | null {
  return sound.kind === 'file' ? ['afplay', sound.path] : null
}

// `lsappinfo info -only bundleid <asn>` prints `"CFBundleIdentifier"="id"` or `bundleID="id"`.
export function frontBundleOf(lsappinfo: string): string | null {
  const match = /(?:"CFBundleIdentifier"|bundleID)\s*=\s*"([^"]+)"/i.exec(lsappinfo)

  return match?.[1] ?? null
}

export function asnOf(front: string): string | null {
  const match = /ASN:[0-9a-fx-]+/i.exec(front)

  return match?.[0] ?? null
}

// ---- Windows: one powershell.exe run per job. The text travels in environment values, never in the script. ----

const WINDOWS_SOUNDS = ['Asterisk', 'Beep', 'Exclamation', 'Hand', 'Question']

// What the script plays: a Windows system sound by name (anything unknown, such as macOS's Glass, is Asterisk),
// a sound file, or nothing.
export function windowsSoundEnv(sound: Sound): { DONE_PING_SOUND: string; DONE_PING_FILE: string } {
  if (sound.kind === 'none') return { DONE_PING_SOUND: '', DONE_PING_FILE: '' }
  if (sound.kind === 'file') return { DONE_PING_SOUND: 'Asterisk', DONE_PING_FILE: sound.path }
  const known = WINDOWS_SOUNDS.find(name => name.toLowerCase() === sound.name.toLowerCase())

  return { DONE_PING_SOUND: known ?? 'Asterisk', DONE_PING_FILE: '' }
}

// A toast under Windows PowerShell's own app id (it has no icon of its own to draw), then the sound.
export const TOAST_SCRIPT = [
  "$ErrorActionPreference = 'Stop'",
  '[void][Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime]',
  '[void][Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime]',
  '$xml = New-Object Windows.Data.Xml.Dom.XmlDocument',
  // No double quote anywhere in these scripts: Windows PowerShell drops them from a -Command argument.
  "$xml.LoadXml('<toast><visual><binding template=''ToastGeneric''><text/><text/><text/></binding></visual><audio silent=''true''/></toast>')",
  "$texts = $xml.GetElementsByTagName('text')",
  '$texts.Item(0).InnerText = $env:DONE_PING_TITLE',
  '$texts.Item(1).InnerText = $env:DONE_PING_SUBTITLE',
  '$texts.Item(2).InnerText = $env:DONE_PING_BODY',
  '$toast = New-Object Windows.UI.Notifications.ToastNotification $xml',
  "[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier('{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\\WindowsPowerShell\\v1.0\\powershell.exe').Show($toast)",
  "try {",
  "  if ($env:DONE_PING_FILE) { (New-Object System.Media.SoundPlayer $env:DONE_PING_FILE).PlaySync() }",
  "  elseif ($env:DONE_PING_SOUND) { [System.Media.SystemSounds]::($env:DONE_PING_SOUND).Play(); Start-Sleep -Milliseconds 700 }",
  '} catch { }',
].join('\n')

// Prints `front` when the foreground window belongs to this process or one of its ancestors (the terminal or the
// desktop app the session runs in), else `away`.
export const FOCUS_SCRIPT = [
  '$q = [char]34',
  "$src = '[DllImport(' + $q + 'user32.dll' + $q + ')] public static extern IntPtr GetForegroundWindow(); [DllImport(' + $q + 'user32.dll' + $q + ')] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint p);'",
  'Add-Type -Namespace DonePing -Name Win -MemberDefinition $src',
  '$front = [uint32]0',
  '[void][DonePing.Win]::GetWindowThreadProcessId([DonePing.Win]::GetForegroundWindow(), [ref]$front)',
  '$seen = @{}',
  '$id = $PID',
  'while ($id -and -not $seen.ContainsKey([int]$id)) {',
  '  $seen[[int]$id] = $true',
  "  $row = Get-CimInstance Win32_Process -Filter ('ProcessId=' + $id) -Property ParentProcessId -ErrorAction SilentlyContinue",
  '  if (-not $row) { break }',
  '  $id = $row.ParentProcessId',
  '}',
  "if ($seen.ContainsKey([int]$front)) { 'front' } else { 'away' }",
].join('\n')

export const powershellArgv = (script: string): string[] => ['powershell.exe', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script]

export function toastEnv(ping: Ping, sound: Sound): Record<string, string> {
  return { DONE_PING_TITLE: ping.title, DONE_PING_SUBTITLE: ping.subtitle, DONE_PING_BODY: ping.body, ...windowsSoundEnv(sound) }
}
