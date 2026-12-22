/**
 * 自检探针：确认「八月（测试）」Agent 已注册、工具目录里有接口测试工具、
 * 接口测试页的对话 scope 被后端接受。
 */

const base = (process.env.MD_BASE_URL || '').replace(/\/+$/, '')
if (!base) {
  console.error('缺少 MD_BASE_URL')
  process.exit(1)
}

async function get(path) {
  const response = await fetch(`${base}${path}`)
  if (!response.ok) throw new Error(`${path} → ${response.status}`)
  return response.json()
}

function fail(message) {
  console.error(`✗ ${message}`)
  process.exit(1)
}

const APITEST_TOOLS = [
  'apitest_list_collections',
  'apitest_get_collection',
  'apitest_create_collection',
  'apitest_save_collection',
  'apitest_save_request',
  'apitest_delete_request',
  'apitest_send_request',
  'apitest_run_collection',
]

const agents = await get('/api/agents')
const august = agents.find((item) => item.slug === 'august')
if (!august) fail('没有找到 august（八月）Agent')
if (august.name !== '八月') fail(`八月名称不对：${august.name}`)
if (!august.enabled) fail('八月 Agent 未启用')
if (august.role !== '测试') fail(`八月职责不对：${august.role}`)
for (const tool of APITEST_TOOLS) {
  if (!august.tools.includes(tool)) fail(`八月缺少工具 ${tool}`)
}
if (august.permissions.commands !== 'deny') fail('八月不应允许执行命令')
if (!august.system_prompt.includes('八月')) fail('八月系统提示词未生效')

const catalog = await get('/api/agents/tools')
const names = new Set(catalog.map((item) => item.name))
for (const tool of APITEST_TOOLS) {
  if (!names.has(tool)) fail(`工具目录缺少 ${tool}`)
}
const apitestCategory = catalog.filter((item) => item.category === 'apitest')
if (apitestCategory.length !== APITEST_TOOLS.length) {
  fail(`apitest 分类工具数不对：${apitestCategory.length}`)
}

// 测试样例：八月靠 apitest_save_request 的 examples 写入、靠 apitest_send_request 的 example 用样例发请求
const saveRequest = catalog.find((item) => item.name === 'apitest_save_request')
if (!saveRequest?.parameters?.properties?.examples) fail('apitest_save_request 没有 examples 参数')
const sendRequest = catalog.find((item) => item.name === 'apitest_send_request')
if (!sendRequest?.parameters?.properties?.example) fail('apitest_send_request 没有 example 参数')

const projects = await get('/api/projects')
const project = Array.isArray(projects) ? projects[0] : null
if (project) {
  const sessions = await get(`/api/projects/${project.id}/chat/sessions?scope=apitest`)
  if (!Array.isArray(sessions)) fail('scope=apitest 的会话列表返回异常')
  const drafts = await get(`/api/projects/${project.id}/chat/draft?scope=apitest`)
  if (!drafts || typeof drafts !== 'object') fail('scope=apitest 的草稿接口返回异常')
}

console.log('✓ 八月 Agent、工具目录与 apitest scope 都正常')
