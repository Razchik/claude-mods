import type { Skin } from '../skin'

// One Dark Pro Darker, the Material-theme variant ("OneDark-Pro-darker.json"): editor
// background #23272e, card surface #1e2227. A terminal draws its own background, so set
// the terminal's colour scheme to One Dark Pro Darker to match; this skin only colours text.
// `syntax` takes the theme's code colours as they are, where the palette alone would borrow
// the tool-kind colours.
const skin: Skin = {
  name: 'one-dark-pro-darker',
  label: 'One Dark Pro Darker',
  palette: {
    read: '#56b6c2',
    write: '#d19a66',
    run: '#98c379',
    search: '#c678dd',
    web: '#61afef',
    mcp: '#e5c07b',
    other: '#abb2bf',
    user: '#61afef',
    fg: '#abb2bf',
    muted: '#7f848e',
    surface: '#1e2227',
    zebra: '#21252b',
    ok: '#98c379',
    err: '#e06c75',
    warn: '#e5c07b',
  },
  light: {
    read: '#0184bc',
    write: '#986801',
    run: '#50a14f',
    search: '#a626a4',
    web: '#4078f2',
    mcp: '#c18401',
    other: '#696c77',
    user: '#4078f2',
    fg: '#383a42',
    muted: '#a0a1a7',
    surface: '#f0f0f1',
    zebra: '#f5f5f6',
    ok: '#50a14f',
    err: '#e45649',
    warn: '#c18401',
  },
  syntax: {
    plain: '#abb2bf',
    comment: '#7f848e',
    keyword: '#c678dd',
    string: '#98c379',
    number: '#d19a66',
    literal: '#d19a66',
    func: '#61afef',
    type: '#e5c07b',
    variable: '#e06c75',
    property: '#e06c75',
  },
  kindIcons: true,
  spinner: ['Compiling', 'Linting', 'Atomizing', 'Bundling', 'Indexing', 'Parsing'],
  done: ['Built', 'Linted', 'Bundled', 'Indexed'],
}

export default skin
