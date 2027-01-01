// 必须在 monaco 之前加载，内置菜单和提示会读取该语言包
import 'monaco-editor/nls/lang/zh-cn.js'
import * as monaco from 'monaco-editor'
import editorWorker from 'monaco-editor/editor/editor.worker.js?worker'
import jsonWorker from 'monaco-editor/language/json/json.worker.js?worker'
import cssWorker from 'monaco-editor/language/css/css.worker.js?worker'
import htmlWorker from 'monaco-editor/language/html/html.worker.js?worker'
import { isDark } from './theme'

;(self as unknown as { MonacoEnvironment: monaco.Environment }).MonacoEnvironment = {
  getWorker(_workerId: string, label: string) {
    if (label === 'json') return new jsonWorker()
    if (label === 'css' || label === 'scss' || label === 'less') return new cssWorker()
    if (label === 'html' || label === 'handlebars' || label === 'razor') return new htmlWorker()
    // TS/JS 不启用语言服务（见下），真被问到也只给通用 worker，不去加载 ts.worker
    return new editorWorker()
  },
}

/**
 * TS/JS 的内置语言服务（补全、悬停、诊断、大纲、格式化……）整体关闭。
 *
 * 这些能力全部依赖独立的 ts.worker，而这个 worker 里含着整个 TypeScript 编译器与标准库
 * （源码约 12MB，打包产物 6.8MB）。只要在编辑器里打开一个 .ts/.js，monaco 就会因为诊断、
 * 代码操作（灯泡）、内联提示、光标处高亮等自动请求而把 worker 拉起来并常驻，内存直接几百 MB。
 * 编辑器里语法高亮由语言定义（definitions/*）单独负责，不受这里影响；语义检查本来也早
 * 就被关掉了（单文件模型会把 .vue 导入、路径别名报成误报）。
 */
const NO_LANGUAGE_SERVICE = {
  completionItems: false,
  hovers: false,
  documentSymbols: false,
  definitions: false,
  references: false,
  documentHighlights: false,
  rename: false,
  diagnostics: false,
  documentRangeFormattingEdits: false,
  signatureHelp: false,
  onTypeFormattingEdits: false,
  codeActions: false,
  inlayHints: false,
}
monaco.typescript.typescriptDefaults.setModeConfiguration(NO_LANGUAGE_SERVICE)
monaco.typescript.javascriptDefaults.setModeConfiguration(NO_LANGUAGE_SERVICE)

export const MONACO_THEME = 'monthdev-light'
export const MONACO_DARK_THEME = 'monthdev-dark'

export function getMonacoTheme() {
  return isDark.value ? MONACO_DARK_THEME : MONACO_THEME
}

monaco.editor.defineTheme(MONACO_DARK_THEME, {
  base: 'vs-dark',
  inherit: true,
  rules: [
    { token: 'comment', foreground: '7f8794', fontStyle: 'italic' },
    { token: 'keyword', foreground: 'c586c0' },
    { token: 'string', foreground: '9ecb7a' },
    { token: 'number', foreground: 'd7ba7d' },
    { token: 'regexp', foreground: 'd7ba7d' },
    { token: 'tag', foreground: 'f0736a' },
    { token: 'attribute.name', foreground: 'd7ba7d' },
    { token: 'delimiter', foreground: 'a2aab6' },
  ],
  colors: {
    'editor.background': '#1b1e24',
    'editor.foreground': '#e8eaee',
    'editorLineNumber.foreground': '#5b636e',
    'editorLineNumber.activeForeground': '#e8eaee',
    'editor.lineHighlightBackground': '#21252c',
    'editor.selectionBackground': '#26406e',
    'editor.inactiveSelectionBackground': '#262b33',
    'editorCursor.foreground': '#e8eaee',
    'editorGutter.background': '#1b1e24',
    'editorIndentGuide.background1': '#2b3039',
    'editorIndentGuide.activeBackground1': '#3b424d',
    'editorWhitespace.foreground': '#2b3039',
    'editorWidget.background': '#21252c',
    'editorWidget.border': '#3b424d',
    'editorOverviewRuler.border': '#00000000',
    'scrollbar.shadow': '#00000000',
    'scrollbarSlider.background': '#e8eaee26',
    'scrollbarSlider.hoverBackground': '#e8eaee38',
    'scrollbarSlider.activeBackground': '#e8eaee4d',
    'minimap.background': '#1b1e24',
    'minimapSlider.background': '#e8eaee26',
    'minimapSlider.hoverBackground': '#e8eaee38',
    'minimapSlider.activeBackground': '#e8eaee4d',
    'diffEditor.insertedTextBackground': '#4cc38a26',
    'diffEditor.removedTextBackground': '#f0736a26',
  },
})

monaco.editor.defineTheme(MONACO_THEME, {
  base: 'vs',
  inherit: true,
  rules: [
    { token: 'comment', foreground: '6b7280', fontStyle: 'italic' },
    { token: 'keyword', foreground: 'a626a4' },
    { token: 'string', foreground: '50a14f' },
    { token: 'number', foreground: '986801' },
    { token: 'regexp', foreground: '986801' },
    { token: 'tag', foreground: 'e45649' },
    { token: 'attribute.name', foreground: '986801' },
    { token: 'delimiter', foreground: '5b6472' },
  ],
  colors: {
    'editor.background': '#ffffff',
    'editor.foreground': '#0f1115',
    'editorLineNumber.foreground': '#9aa1ad',
    'editorLineNumber.activeForeground': '#0f1115',
    'editor.lineHighlightBackground': '#f6f7f9',
    'editor.selectionBackground': '#dbeafe',
    'editor.inactiveSelectionBackground': '#eef1f5',
    'editorCursor.foreground': '#0f1115',
    'editorGutter.background': '#ffffff',
    'editorIndentGuide.background1': '#e3e6ea',
    'editorIndentGuide.activeBackground1': '#cbd2da',
    'editorWhitespace.foreground': '#e3e6ea',
    'editorWidget.background': '#ffffff',
    'editorWidget.border': '#e3e6ea',
    'editorOverviewRuler.border': '#00000000',
    'scrollbar.shadow': '#00000000',
    'scrollbarSlider.background': '#0f11151f',
    'scrollbarSlider.hoverBackground': '#0f11152e',
    'scrollbarSlider.activeBackground': '#0f11153d',
    'minimap.background': '#ffffff',
    'minimapSlider.background': '#0f11151f',
    'minimapSlider.hoverBackground': '#0f11152e',
    'minimapSlider.activeBackground': '#0f11153d',
    'diffEditor.insertedTextBackground': '#12805c1a',
    'diffEditor.removedTextBackground': '#b423181a',
  },
})

export * from 'monaco-editor'
