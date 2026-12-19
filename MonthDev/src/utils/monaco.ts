// 必须在 monaco 之前加载，内置菜单和提示会读取该语言包
import 'monaco-editor/nls/lang/zh-cn.js'
import * as monaco from 'monaco-editor'
import editorWorker from 'monaco-editor/editor/editor.worker.js?worker'
import jsonWorker from 'monaco-editor/language/json/json.worker.js?worker'
import cssWorker from 'monaco-editor/language/css/css.worker.js?worker'
import htmlWorker from 'monaco-editor/language/html/html.worker.js?worker'
import tsWorker from 'monaco-editor/language/typescript/ts.worker.js?worker'
import { isDark } from './theme'

;(self as unknown as { MonacoEnvironment: monaco.Environment }).MonacoEnvironment = {
  getWorker(_workerId: string, label: string) {
    if (label === 'json') return new jsonWorker()
    if (label === 'css' || label === 'scss' || label === 'less') return new cssWorker()
    if (label === 'html' || label === 'handlebars' || label === 'razor') return new htmlWorker()
    if (label === 'typescript' || label === 'javascript') return new tsWorker()
    return new editorWorker()
  },
}

// 编辑器里的模型是单文件内存文本，不参与项目级 tsconfig / 依赖解析：
// 语义检查会把 .vue 导入、路径别名、node_modules 等报成误报，这里只保留语法检查。
const tsDiagnostics = {
  noSemanticValidation: true,
  noSyntaxValidation: false,
  noSuggestionDiagnostics: true,
}
monaco.typescript.typescriptDefaults.setDiagnosticsOptions(tsDiagnostics)
monaco.typescript.javascriptDefaults.setDiagnosticsOptions(tsDiagnostics)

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
