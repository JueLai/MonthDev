<script setup lang="ts">
import { computed } from 'vue'
import { Icon, addCollection } from '@iconify/vue'
import { icons } from '@iconify-json/vscode-icons'

addCollection(icons)

const props = withDefaults(
  defineProps<{
    name: string
    type?: 'file' | 'directory'
    expanded?: boolean
    size?: number
    icon?: string
  }>(),
  {
    type: 'file',
    expanded: false,
    size: 15,
    icon: '',
  },
)

const FILE_NAMES: Record<string, string> = {
  'package.json': 'npm',
  'package-lock.json': 'npm',
  'pnpm-lock.yaml': 'pnpm',
  'yarn.lock': 'yarn',
  'tsconfig.json': 'tsconfig',
  'vite.config.ts': 'vite',
  'vite.config.js': 'vite',
  'vitest.config.ts': 'vitest',
  dockerfile: 'docker',
  'docker-compose.yml': 'docker',
  'docker-compose.yaml': 'docker',
  '.gitignore': 'git',
  '.gitattributes': 'git',
  '.editorconfig': 'editorconfig',
  '.env': 'dotenv',
  '.env.example': 'dotenv',
  'readme.md': 'markdown',
  'uvicorn.err.log': 'log',
  'uvicorn.out.log': 'log',
  '.credential.key': 'key',
}

const FILE_EXTS: Record<string, string> = {
  ts: 'typescript',
  tsx: 'reactts',
  js: 'js',
  mjs: 'js',
  cjs: 'js',
  jsx: 'reactjs',
  vue: 'vue',
  json: 'json',
  jsonc: 'json',
  md: 'markdown',
  mdx: 'markdown',
  html: 'html',
  htm: 'html',
  css: 'css',
  scss: 'scss',
  sass: 'scss',
  less: 'less',
  yml: 'yaml',
  yaml: 'yaml',
  toml: 'toml',
  ini: 'ini',
  sql: 'sql',
  xml: 'xml',
  py: 'python',
  java: 'java',
  go: 'go',
  rs: 'rust',
  c: 'c',
  h: 'c',
  cpp: 'cpp',
  cc: 'cpp',
  cxx: 'cpp',
  hpp: 'cpp',
  cs: 'csharp',
  php: 'php',
  rb: 'ruby',
  sh: 'shell',
  bash: 'shell',
  zsh: 'shell',
  ps1: 'powershell',
  psm1: 'powershell',
  svg: 'svg',
  png: 'image',
  jpg: 'image',
  jpeg: 'image',
  gif: 'image',
  webp: 'image',
  ico: 'image',
  bmp: 'image',
  txt: 'text',
  log: 'log',
  lock: 'json',
  key: 'key',
  pem: 'key',
  pfx: 'key',
  p12: 'key',
  woff: 'font',
  woff2: 'font',
  ttf: 'font',
  otf: 'font',
  eot: 'font',
  zip: 'zip',
  tar: 'zip',
  gz: 'zip',
  '7z': 'zip',
  rar: 'zip',
  pdf: 'pdf',
}

const FOLDER_NAMES: Record<string, string> = {
  src: 'folder-type-src',
  components: 'folder-type-component',
  views: 'folder-type-view',
  router: 'folder-type-route',
  routes: 'folder-type-route',
  api: 'folder-type-api',
  services: 'folder-type-services',
  assets: 'folder-type-asset',
  static: 'folder-type-asset',
  public: 'folder-type-public',
  docs: 'folder-type-docs',
  doc: 'folder-type-docs',
  test: 'folder-type-test',
  tests: 'folder-type-test',
  api_tests: 'folder-type-test',
  node_modules: 'folder-type-node',
  '.git': 'folder-type-git',
  '.vscode': 'folder-type-vscode',
  dist: 'folder-type-dist',
  build: 'folder-type-dist',
  script: 'folder-type-script',
  scripts: 'folder-type-script',
  execution: 'folder-type-script',
  agents: 'folder-type-bot',
  images: 'folder-type-images',
  img: 'folder-type-images',
  env: 'folder-type-environments',
  environments: 'folder-type-environments',
  config: 'folder-type-config',
  '__pycache__': 'folder-type-python',
  python: 'folder-type-python',
  '.github': 'folder-type-github',
  app: 'folder-type-app',
}

function fileType(name: string) {
  const lower = name.toLowerCase()
  if (lower.endsWith('.d.ts')) return 'typescriptdef'
  if (FILE_NAMES[lower]) return FILE_NAMES[lower]
  if (lower.startsWith('tsconfig.')) return 'tsconfig'
  if (lower.startsWith('vite.config.')) return 'vite'
  if (lower.startsWith('vitest.config.')) return 'vitest'
  if (lower.startsWith('.env')) return 'dotenv'
  if (lower.startsWith('docker-compose.')) return 'docker'
  if (lower.startsWith('package') && lower.endsWith('.json')) return 'npm'
  const extension = lower.includes('.') ? lower.split('.').pop() ?? '' : ''
  return FILE_EXTS[extension] ?? 'text'
}

const iconName = computed(() => {
  if (props.icon) return props.icon
  if (props.type === 'directory') {
    const base = FOLDER_NAMES[props.name.toLowerCase()] ?? 'default-folder'
    return `vscode-icons:${base}${props.expanded ? '-opened' : ''}`
  }
  return `vscode-icons:file-type-${fileType(props.name)}`
})
</script>

<template>
  <Icon
    :icon="iconName"
    :width="size"
    :height="size"
    class="file-type-icon"
    aria-hidden="true"
  />
</template>

<style scoped>
.file-type-icon {
  display: inline-block;
  flex-shrink: 0;
  vertical-align: middle;
}
</style>
