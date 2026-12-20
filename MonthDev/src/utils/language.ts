const languageByExtension: Record<string, string> = {
  ts: 'typescript',
  tsx: 'typescript',
  js: 'javascript',
  jsx: 'javascript',
  mjs: 'javascript',
  cjs: 'javascript',
  vue: 'html',
  html: 'html',
  htm: 'html',
  json: 'json',
  jsonc: 'json',
  md: 'markdown',
  markdown: 'markdown',
  css: 'css',
  scss: 'scss',
  less: 'less',
  py: 'python',
  java: 'java',
  go: 'go',
  rs: 'rust',
  rb: 'ruby',
  php: 'php',
  c: 'c',
  h: 'c',
  cpp: 'cpp',
  cc: 'cpp',
  hpp: 'cpp',
  cs: 'csharp',
  sql: 'sql',
  sh: 'shell',
  bash: 'shell',
  ps1: 'powershell',
  yml: 'yaml',
  yaml: 'yaml',
  xml: 'xml',
  toml: 'ini',
  ini: 'ini',
  txt: 'plaintext',
}

export function detectLanguage(fileName: string): string {
  const extension = fileName.split('.').pop()?.toLowerCase() ?? ''
  return languageByExtension[extension] ?? 'plaintext'
}

/** 状态栏展示用的语言名称，与 Monaco 语法高亮标识解耦（如 .vue 在 Monaco 中按 html 高亮）。 */
const languageLabels: Record<string, string> = {
  vue: 'Vue',
  ts: 'TypeScript',
  tsx: 'TypeScript',
  js: 'JavaScript',
  jsx: 'JavaScript',
  mjs: 'JavaScript',
  cjs: 'JavaScript',
  json: 'JSON',
  jsonc: 'JSONC',
  md: 'Markdown',
  markdown: 'Markdown',
  html: 'HTML',
  htm: 'HTML',
  css: 'CSS',
  scss: 'SCSS',
  less: 'Less',
  py: 'Python',
  java: 'Java',
  go: 'Go',
  rs: 'Rust',
  rb: 'Ruby',
  php: 'PHP',
  c: 'C',
  h: 'C',
  cpp: 'C++',
  cc: 'C++',
  hpp: 'C++',
  cs: 'C#',
  sql: 'SQL',
  sh: 'Shell 脚本',
  bash: 'Shell 脚本',
  ps1: 'PowerShell',
  yml: 'YAML',
  yaml: 'YAML',
  xml: 'XML',
  toml: 'TOML',
  ini: 'INI',
  txt: '纯文本',
}

export function languageLabel(fileName: string): string {
  const name = fileName.split('/').pop()?.toLowerCase() ?? ''
  if (name === 'dockerfile') return 'Dockerfile'
  const dot = name.lastIndexOf('.')
  if (dot < 0) return '纯文本'
  const extension = name.slice(dot + 1)
  return languageLabels[extension] ?? extension.toUpperCase()
}

/** 常见语言在语言占比条中的配色，取值与 Gitea / GitHub Linguist 保持一致。 */
const languageColors: Record<string, string> = {
  vue: '#41b883',
  typescript: '#3178c6',
  javascript: '#f1e05a',
  html: '#e34c26',
  css: '#563d7c',
  scss: '#c6538c',
  sass: '#a53b70',
  less: '#1d365d',
  json: '#292929',
  yaml: '#cb171e',
  markdown: '#083fa1',
  python: '#3572a5',
  java: '#b07219',
  go: '#00add8',
  rust: '#dea584',
  ruby: '#701516',
  php: '#4f5d95',
  c: '#555555',
  'c++': '#f34b7d',
  'c#': '#178600',
  'objective-c': '#438eff',
  swift: '#f05138',
  kotlin: '#a97bff',
  dart: '#00b4ab',
  shell: '#89e051',
  powershell: '#012456',
  batchfile: '#c1f12e',
  dockerfile: '#384d54',
  makefile: '#427819',
  sql: '#e38c00',
  xml: '#0060ac',
  ini: '#d1dbe0',
  lua: '#000080',
  perl: '#0298c3',
  r: '#198ce7',
  scala: '#c22d40',
  elixir: '#6e4a7e',
  haskell: '#5e5086',
  clojure: '#db5855',
  groovy: '#4298b8',
  assembly: '#6e4c13',
  hcl: '#844fba',
  nix: '#7e7eff',
  zig: '#ec915c',
}

/** 语言配色；未收录的语言按名称散列到固定色相，保证同一语言颜色稳定。 */
export function languageColor(name: string): string {
  const key = name.toLowerCase()
  const color = languageColors[key]
  if (color) return color
  let hash = 0
  for (let index = 0; index < key.length; index += 1) {
    hash = (hash * 31 + key.charCodeAt(index)) % 360
  }
  return `hsl(${hash}, 45%, 55%)`
}

/** 是否是可直接在浏览器中打开的 HTML 文件。 */
export function isHtmlFile(fileName: string): boolean {
  return /\.html?$/i.test(fileName)
}

/** 是否是支持预览的 Markdown 文件。 */
export function isMarkdownFile(fileName: string): boolean {
  return /\.(md|markdown)$/i.test(fileName)
}

/** 是否是浏览器可直接渲染的图片文件。 */
export function isImageFile(fileName: string): boolean {
  return /\.(png|jpe?g|gif|webp|bmp|ico|svg|avif)$/i.test(fileName)
}
