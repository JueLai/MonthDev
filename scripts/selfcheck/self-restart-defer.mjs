/**
 * 自检探针：自举重启的排队语义（queued 阶段、阻挡者名单、其它 Agent 的 15s 宽限）。
 *
 * 直接加载影子实例的构建产物（MD_DIST_DIR），在探针进程里造假轮次来驱动排队逻辑：
 * 1. 只等「发起方自己这一轮」+ 其它 Agent 的一小段宽限，restartState() 返回 queued 并列出阻挡者；
 * 2. 别的会话结束后，阻挡者只剩发起方自己；
 * 3. 别的 Agent 一直不结束，过了 15s 宽限就不再计入阻挡（别的项目的长任务不该拖住重启）；
 * 4. 发起方这一轮结束 → kickDeferredRestart() 立刻排定重启（stage 变 restarting），不等下一个节拍。
 */

import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const distDir = process.env.MD_DIST_DIR || ''
if (!distDir) {
  console.error('缺少 MD_DIST_DIR')
  process.exit(1)
}

// 必须赶在导入构建产物之前：这条探针用一次性数据目录，别碰真实数据
process.env.DATA_DIR = mkdtempSync(path.join(tmpdir(), 'md-selfrestart-'))
process.env.MONTHDEV_ENV_FILE = path.join(process.env.DATA_DIR, 'no-such.env')

const load = (rel) => import(pathToFileURL(path.join(distDir, rel)).href)
// 一次性数据目录里先把表建好：排队逻辑会查 agent_runs
const { ensureSchema } = await load('db/bootstrap.js')
ensureSchema()
// 探针里不让「排定重启」真的把进程关掉
const { registerShutdownHandler } = await load('lib/lifecycle.js')
registerShutdownHandler(() => {})
const { scheduleDeferredRestart, kickDeferredRestart, restartState, listRunningAgents } =
  await load('services/selfRestart.js')
const { createTurn, finishTurn } = await load('services/agents/turnStream.js')

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const fail = (message) => {
  console.error(`✗ ${message}`)
  process.exit(1)
}
const labelsOf = (state) => state.blocking.map((item) => item.label).join(' · ')

const OWN = 'sess-own-0001'
const OTHER = 'sess-other-0002'
const LONG_TASK = 'sess-long-task'

const ownTurn = createTurn(OWN)
const otherTurn = createTurn(OTHER)
const longTurn = createTurn(LONG_TASK)
const startedAt = Date.now()

scheduleDeferredRestart({ selfSessionId: OWN, waitForOthers: true })

// 1. 刚排队：queued（等发起方本轮回答写完），自己与其它 Agent（宽限期内）都在阻挡名单里
const first = restartState()
if (first.stage !== 'queued') fail(`等本轮回答写完的阶段 stage 应为 queued，实际 ${first.stage}`)
if (!first.blocking.some((item) => item.kind === 'chat' && item.id === OWN)) {
  fail(`阻挡者里应有发起方自己（${OWN}），实际 ${labelsOf(first)}`)
}
if (!first.blocking.some((item) => item.id === OTHER)) {
  fail(`宽限期内其它 Agent 也应计入阻挡者，实际 ${labelsOf(first)}`)
}
console.log(`[通过] 排队中：stage=queued，阻挡者=${labelsOf(first)}`)

// 2. 别的会话结束后，只剩发起方自己
finishTurn(otherTurn)
await sleep(2_600)
const second = restartState()
if (second.stage !== 'queued') fail(`别的会话结束后仍应 queued（自己还没写完），实际 ${second.stage}`)
if (second.blocking.some((item) => item.id === OTHER)) {
  fail(`别的会话已结束，不该再算阻挡者：${labelsOf(second)}`)
}
if (!second.blocking.some((item) => item.id === OWN)) {
  fail('发起方自己那一轮仍在跑，必须继续等它，否则会落库半截回答')
}
console.log('[通过] 别的会话结束后：只剩发起方自己在阻挡')

// 3. 长任务一直不结束：过了 15s 宽限就不再计入阻挡（发起方自己仍在等）
// 多留 2s：队列是每 2s 一个节拍刷新的，得让宽限过后的那一拍跑完再读
await sleep(Math.max(0, 18_000 - (Date.now() - startedAt)))
const third = restartState()
if (third.blocking.some((item) => item.id === LONG_TASK)) {
  fail(`过了 15s 宽限，长任务不该还在阻挡名单里：${labelsOf(third)}`)
}
if (!third.blocking.some((item) => item.id === OWN)) {
  fail('宽限用尽后仍必须等发起方自己那一轮')
}
console.log(`[通过] 宽限用尽（${Math.round((Date.now() - startedAt) / 1000)}s）：其它项目的长任务不再拖住重启`)
finishTurn(longTurn)

// 4. 发起方这一轮结束 → 立刻排定重启
finishTurn(ownTurn)
// 轮次收尾会催一下排队（chat.ts 的 executeTurn 就这么调）：不等下一个 2s 节拍就排定重启
kickDeferredRestart()
let stage = restartState().stage
for (let i = 0; i < 20 && stage !== 'restarting'; i += 1) {
  await sleep(200)
  stage = restartState().stage
}
if (stage !== 'restarting') fail(`自己写完后应排定重启（restarting），实际 ${stage}`)
if (listRunningAgents().length !== 0) fail('轮次都结束后不该还有运行中的 Agent')
console.log('[通过] 本轮回答写完 → 立即排定重启（restarting）')

console.log('[通过] 自举重启排队：queued 阶段带阻挡者 / 15s 宽限 / 自己写完立刻重启')
process.exit(0)
