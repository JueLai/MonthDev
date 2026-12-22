/**
 * self_check 探针：验证 apply_patch 的行级匹配与 ask_user 推荐选项整理逻辑。
 *
 * 由 self_check 的 checks 参数触发，环境变量 MD_DIST_DIR 指向隔离构建产物。
 * 任何断言失败都以非 0 退出码结束。
 */
import assert from 'node:assert/strict'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const distDir = process.env.MD_DIST_DIR
if (!distDir) {
  console.error('缺少 MD_DIST_DIR（只能由 self_check 的 checks 调用）')
  process.exit(2)
}

const load = (relative) => import(pathToFileURL(path.join(distDir, relative)).href)
const diff = await load('services/agents/toolsDiff.js')

const checks = []
function check(name, run) {
  try {
    run()
    checks.push(`[通过] ${name}`)
  } catch (error) {
    checks.push(`[失败] ${name}：${error.message}`)
    process.exitCode = 1
  }
}

check('混合换行文件里也能匹配 LF 区段的 old_text', () => {
  const content = 'line1\r\nline2\nline3\r\nline4'
  const matches = diff.findPatchMatches(content, 'line2\nline3')
  assert.equal(matches.length, 1)
  assert.equal(matches[0].line, 2)
  const out = diff.applyPatchMatch(content, matches[0], 'LINE2\nLINE3')
  assert.equal(out, 'line1\r\nLINE2\nLINE3\r\nline4')
})

check('多行替换沿用命中区段原有的行尾风格', () => {
  const content = 'a\r\nb\r\n'
  const matches = diff.findPatchMatches(content, 'b')
  assert.equal(matches.length, 1)
  const out = diff.applyPatchMatch(content, matches[0], 'x\ny')
  assert.equal(out, 'a\r\nx\r\ny\r\n')
})

check('old_text 重复出现时全部列出', () => {
  const matches = diff.findPatchMatches('a\na\na', 'a', 8)
  assert.equal(matches.length, 3)
  assert.deepEqual(
    matches.map((item) => item.line),
    [1, 2, 3]
  )
})

check('old_text 带结尾换行时连行尾一起替换', () => {
  const content = 'a\nb\nc\n'
  const matches = diff.findPatchMatches(content, 'a\nb\n')
  assert.equal(matches.length, 1)
  const out = diff.applyPatchMatch(content, matches[0], 'A\n')
  assert.equal(out, 'A\nc\n')
})

check('未匹配提示给出最相似位置与不符的行', () => {
  const content = 'function f() {\n  const a = 1\n  return a\n}\n'
  const hint = diff.buildPatchMissHint(content, 'const a = 1\n  return  b')
  assert.match(hint, /最相似位置：第 2 行/)
  assert.match(hint, /old_text 中不符的行/)
})

const tools = await load('services/agents/tools.js')
check('单选题推荐选项被置顶且唯一', () => {
  const [single] = tools.normalizeQuestions([
    { question: '用哪个？', options: [{ label: 'A' }, { label: 'B', recommended: true }, { label: 'C' }] },
  ])
  assert.equal(single.options[0].label, 'B')
  assert.equal(single.options[0].recommended, true)
  assert.equal(single.options.filter((item) => item.recommended).length, 1)
})

check('单选题未标推荐时默认第一个，多选题不保留标记', () => {
  const [single, multi] = tools.normalizeQuestions([
    { question: '选一个', options: [{ label: 'X' }, { label: 'Y' }] },
    { question: '多选', type: 'multi', options: [{ label: 'A', recommended: true }, { label: 'B' }] },
  ])
  assert.equal(single.options[0].label, 'X')
  assert.equal(single.options[0].recommended, true)
  assert.equal(multi.options.some((item) => item.recommended), false)
})

console.log(checks.join('\n'))
