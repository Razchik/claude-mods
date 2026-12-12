import { expect, test } from 'claude-code/testing'

import { CAPTION_MAX, captionFor, shortUrl } from './caption.ts'

const BROWSER = 'mcp__Claude_Browser__computer'

test('a click names the element, with the page title', async () => {
  const c = captionFor('mcp__playwright__browser_click', { element: 'Sign in' }, ['Page title: Log in to Example\nURL: https://example.com/login'])
  expect(c).toBe("after click on 'Sign in' - Log in to Example")
})

test('a click with only a place says where, and the address stands in for a missing title', async () => {
  const c = captionFor(BROWSER, { action: 'left_click', coordinate: [640.4, 360] }, ['Opened https://www.example.com/login?next=/a#top'])
  expect(c).toBe('after click at 640,360 - example.com/login')
})

test('a plain screenshot, a zoom and a navigation', async () => {
  expect(captionFor(BROWSER, { action: 'screenshot' }, [])).toBe('screenshot')
  expect(captionFor(BROWSER, { action: 'zoom', region: [0, 0, 10, 10] }, [])).toBe('zoom')
  expect(captionFor('mcp__Claude_Browser__navigate', { url: 'https://example.com/docs/?q=1' }, [])).toBe('after navigating to example.com/docs - example.com/docs')
})

test('typed text is never repeated, a short key is', async () => {
  expect(captionFor(BROWSER, { action: 'type', text: 'hunter2-my-password' }, [])).toBe('after typing')
  expect(captionFor(BROWSER, { action: 'key', text: 'Enter' }, [])).toBe('after key Enter')
  expect(captionFor(BROWSER, { action: 'scroll', scroll_direction: 'down' }, [])).toBe('after scroll down')
})

test('the address drops its query and fragment, which can carry tokens', async () => {
  expect(shortUrl('https://user:pw@www.example.com/a/b/?token=abc#frag')).toBe('example.com/a/b')
  expect(shortUrl('not a url')).toBe('')
})

test('in a batch each picture follows its own action', async () => {
  const input = {
    actions: [
      { name: 'computer', input: { action: 'left_click', coordinate: [1, 2] } },
      { name: 'computer', input: { action: 'screenshot' } },
      { name: 'computer', input: { action: 'key', text: 'Tab' } },
      { name: 'computer', input: { action: 'zoom' } },
    ],
  }
  expect(captionFor('mcp__Claude_Browser__browser_batch', input, [], 0, 2)).toBe('after click at 1,2')
  expect(captionFor('mcp__Claude_Browser__browser_batch', input, [], 1, 2)).toBe('zoom after key Tab')
})

test('Read names the picture file', async () => {
  expect(captionFor('Read', { file_path: 'C:\\Users\\me\\shots\\login.png' }, [])).toBe('picture file login.png')
})

test('a long title is cut, and the caption never passes its limit', async () => {
  const c = captionFor(BROWSER, { action: 'left_click', element: 'x'.repeat(80) }, [`Title: ${'y'.repeat(200)}`])
  expect(c.length).toBeLessThanOrEqual(CAPTION_MAX)
  expect(c).toContain('…')
})
