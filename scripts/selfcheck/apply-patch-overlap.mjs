/**
 * 自检探针：apply_patch 多 hunk 重叠时的报错必须说清原因。
 *
 * edits 是按顺序作用在同一份中间内容上的，前面一处改掉的区域，
 * 后面再拿「原文里的 old_text」去匹配必然失败。过去只报「未找到 + 相似位置」，
 * 而相似位置显示的是已被改过的中间内容，看起来就像文件内容不对，容易反复重试。
 * 现在要报「在原文里存在，但已被第 N 处改动覆盖」。
 *
 * 直接跑隔离构建产物里的纯函数（toolsDiff 不依赖数据库），不碰任何真实项目。
 */

import path from 'node:path'
import { pathToFileURL } from 'node:url'

const distDir = process.env.MD_DIST_DIR
if (!distDir) {
  console.error('缺少 MD_DIST_DIR')
  process.exit(1)
}

function expect(condition, message) {
  if (!condition) {
    console.error(`✗ ${message}`)
    process.exit(1)
  }
}

const diffModule = await import(pathToFileURL(path.join(distDir, 'services', 'agents', 'toolsDiff.js')).href)
const applyPatchHunks = diffModule.applyPatchHunks
expect(typeof applyPatchHunks === 'function', '构建产物里没有 applyPatchHunks')

try {
  const text = [
    "<script setup lang=\"ts\">",
    "import { useStore } from './store'",
    'const a = 1',
    'const b = 2',
    '</script>',
    '',
  ].join('\n')

  // 1) 与那次真实误用同样的场景：第 2 处 old_text 跨了第 1 处已改掉的行
  const overlap = applyPatchHunks(
    text,
    [
      {
        old_text: "import { useStore } from './store'",
        new_text: "import type { Probe } from './probe'\nimport { useStore } from './store'",
      },
      {
        old_text: "<script setup lang=\"ts\">\nimport { useStore } from './store'",
        new_text: '<script setup lang="ts">\nimport { other } from "./other"',
      },
    ],
    true
  )

  expect(overlap.failures.length === 1, `应只有 1 处失败：${JSON.stringify(overlap.failures)}`)
  const message = overlap.failures[0]
  expect(message.includes('第 2 处'), `报错应指出是第 2 处：${message}`)
  expect(
    message.includes('在原文里存在') && message.includes('已被第 1 处改动覆盖'),
    `应说明被第 1 处改动覆盖，而不是「未找到」：${message}`
  )
  expect(
    message.includes('合并成一处') || message.includes('拆成多次'),
    `应给出合并/拆分改动的建议：${message}`
  )
  expect(
    !message.includes('最相似位置'),
    `重叠场景不该再输出会误导的「最相似位置」：${message}`
  )
  expect(overlap.content === text, '失败时必须整体回滚，内容保持原文')

  // 2) 文件里真的没有这段：仍然是「未找到」，且可以附带相似位置
  //（old_text 里有能对上的行，相似位置提示才有内容）
  const missing = applyPatchHunks(
    text,
    [{ old_text: 'const a = 1\nconst b = 999', new_text: 'const a = 10' }],
    false
  )
  expect(missing.failures.length === 1, `应报 1 处失败：${JSON.stringify(missing.failures)}`)
  expect(missing.failures[0].includes('未在文件中找到'), `应报未找到：${missing.failures[0]}`)
  expect(
    missing.failures[0].includes('最相似位置'),
    `未找到时应附带相似位置提示：${missing.failures[0]}`
  )
  expect(missing.content === text, '失败时必须整体回滚')

  // 3) 不重叠的多处改动照常全部应用（回归）
  const ok = applyPatchHunks(
    text,
    [
      { old_text: 'const a = 1', new_text: 'const a = 10' },
      { old_text: 'const b = 2', new_text: 'const b = 20' },
    ],
    true
  )
  expect(ok.failures.length === 0, `不重叠的改动应成功：${JSON.stringify(ok.failures)}`)
  expect(
    ok.content.includes('const a = 10') && ok.content.includes('const b = 20'),
    `两处改动都应生效：${ok.content}`
  )

  console.log('✓ apply_patch 重叠改动报错准确，未找到与重叠能被区分，正常多 hunk 仍工作')
} catch (error) {
  console.error(`✗ ${error instanceof Error ? error.message : String(error)}`)
  process.exit(1)
}
