/** 项目文档目录名（按后端的实际返回为准，这里只是兜底默认）；旧目录 docs/ 只做迁移入口 */
export const DOC_ROOT = 'md-docs'
export const LEGACY_DOC_ROOT = 'docs'
export const DOC_ASSETS_DIR = 'assets'

export const DOC_EXTENSIONS = ['.md', '.txt']

const CATEGORY_LABELS: Record<string, string> = {
  design: '设计文档',
  dev: '开发文档',
  api: '接口文档',
  test: '测试文档',
}

export function categoryLabel(name: string): string {
  if (name === DOC_ASSETS_DIR) return '静态资源'
  return CATEGORY_LABELS[name] ?? name
}

export function extensionOf(name: string): string {
  const index = name.lastIndexOf('.')
  return index === -1 ? '' : name.slice(index).toLowerCase()
}

/** 新建/重命名文档时的名称规整：无扩展名补 .md，非 .md/.txt 返回 null。 */
export function normalizeDocName(raw: string): string | null {
  const name = raw.trim()
  if (!name) return null

  const extension = extensionOf(name)
  if (!extension) return `${name}.md`
  return DOC_EXTENSIONS.includes(extension) ? name : null
}
