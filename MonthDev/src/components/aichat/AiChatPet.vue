<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'

/**
 * 输入框上沿的桌宠：角色表情图（public/pet）+ CSS 分层动画。
 * 表情随对话状态切换（空闲 / 思考 / 干活），支持点击互动与右键设置。
 * 素材来源见 public/pet/NOTICE.md。
 */

type PetState = 'idle' | 'think' | 'work'
type PetSize = 'sm' | 'md' | 'lg'
/** 表情图：发呆 / 工作 */
type PetFace = 'daze' | 'work'

const props = defineProps<{
  /** 当前是否有回答在跑 */
  busy: boolean
  /** 运行中最后一个内容块类型：think 表示正在推理，其余按干活处理 */
  lastBlock: 'text' | 'think' | 'tool' | 'compaction' | null
}>()

const FACES: PetFace[] = ['daze', 'work']
const FACE_URL: Record<PetFace, string> = {
  // 自己生成的图（见 scripts/process-pet-frames.py）
  daze: '/pet/daze.png',
  work: '/pet/work.png',
}
/** 各表情图的宽高比（与图片实际尺寸一致），用来算头顶留白 */
const FACE_ASPECT: Record<PetFace, number> = {
  daze: 512 / 337,
  work: 447 / 512,
}

const STORAGE_KEY = 'monthdev.aiChat.pet'
/** 形象显示尺寸（正方形舞台边长）：图本身不是方的，按宽度铺满舞台 */
const SIZE_PX: Record<PetSize, number> = { sm: 92, md: 120, lg: 152 }
/**
 * 每个尺寸档位往下沉多少像素（脚底/爪尖压过输入框上边框的距离）。
 * 三档各算各的，嫌哪一档离得远就直接改这里的数字：数字越大沉得越深。
 */
const SINK_PX: Record<PetSize, number> = { sm: 12, md: 16, lg: 20 }

interface PetPrefs {
  /** 收起成小按钮 */
  hidden: boolean
  size: PetSize
  /** 是否显示台词气泡 */
  speech: boolean
}

const DEFAULT_PREFS: PetPrefs = { hidden: false, size: 'md', speech: true }

function loadPrefs(): PetPrefs {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return { ...DEFAULT_PREFS }
    const data = JSON.parse(raw) as Partial<PetPrefs>
    return {
      hidden: data.hidden === true,
      size: data.size === 'sm' || data.size === 'lg' ? data.size : 'md',
      speech: data.speech !== false,
    }
  } catch {
    return { ...DEFAULT_PREFS }
  }
}

const prefs = ref<PetPrefs>(loadPrefs())
watch(
  prefs,
  (value) => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(value))
    } catch {
      // 隐私模式下 localStorage 不可写，忽略即可
    }
  },
  { deep: true },
)

// ------------------------------------------------------------ 台词

/** 闲聊台词：点一下鲸鱼娘时随机冒一句 */
const POKE_LINES = [
  'token 来，token 来～',
  '白米饭~',
  '哦鲸鲸！',
  '本鲸在呢',
  '别戳了，鱼鳞要掉了',
  '摸鱼中，请勿打扰',
  '再戳就要收费了哦',
  '思考很费白米饭的',
  '咕噜咕噜…冒泡中',
  '一口一个 bug',
  '今天也要好好写代码呀',
  '鲸鱼也是要午休的',
  '要不要一起摸会儿鱼',
  '被你发现了',
  '戳我干嘛，去写代码',
  '这条需求有点重，容我想想',
  '我在吐泡泡，不在发呆',
  '水逆退散，编译一次过',
  '我又没说累',
  '摸头可以，摸鱼不行',
  '一鲸落，万 bug 生',
  '记得喝水，别像我一样泡在水里还渴',
  '让我看看这次又写了什么 bug',
  '我泡在代码海里，味道还行',
  '本鲸今天心情不错',
  '叫我就叫，别拍水',
  '再点一下，就叫你起床',
  '长夜将至，先把构建跑起来',
]

/**
 * 使用小提示：右键菜单、点击、空闲时都可能冒一句。
 * 每一条都对应 MonthDev 里的真实功能，改功能时记得同步改这里。
 */
const TIP_LINES = [
  '我可以拖着走，双击就回到原位',
  '右键我可以调大小、关台词',
  '终端里 Ctrl+Shift+C 复制、Ctrl+Shift+V 粘贴，Ctrl+C 还是中断',
  '对话区按 Ctrl 加号 / 减号调字号，Ctrl+0 复原',
  '文件树里按 Delete 能删掉选中的文件',
  '按住 Ctrl 点文件名能多选，Shift 点是连选一段',
  '输入框上沿那条缝能拖动，调输入框高度',
  '输入 / 叫出技能和命令，输入 @ 引用文件',
  '新建文件名填好以后，点别处也会照样建出来',
  '文档页里仓库根的 README 和 docs 是分开显示的',
  '一轮回答结束，本轮新开的终端我会自动收掉',
  '鼠标停在文件树上能看到删除按钮，不用右键',
  '把图片拖进输入框就能当附件',
  '等审批时状态会挂在输入框上方，点一下跳到那条工具',
  '终端高度可以用 ↑ ↓ 键调，不用非得拖分隔线',
  '版本页右侧面板宽度能用 ← → 键微调',
  '接口测试里 Ctrl+Enter 直接发请求',
  '按 Escape 能收掉菜单和弹层',
]

/** 每次开始工作时的开场白，随机挑一句 */
const WORK_GREETINGS = [
  '你好！我是claude！',
  '开工啦，白米饭给我留一份',
  '来活了来活了',
  '交给我，你歇着',
  '这段活我熟，放这',
  '坐好，要开工了',
]

/**
 * 干活时的提示：开始一轮回答时有机会冒一句。
 * 这些是干活时更用得上的操作，包括怎么把面板拉成只留对话的 vibe 模式。
 */
const WORK_TIP_LINES = [
  '对话面板往左拖到底，能换成只留对话的 vibe 模式',
  '嫌屏幕挤就把面板往左拉，拉到头还藏着另一个模式',
  '输入框上沿那条缝能往上拖，写长需求更舒服',
  '要我停就按停止，别急着重开一轮',
  '审批弹出来时我会停下来等，点确认就好',
  '长任务可以放着跑，好了我会叫你',
  '跑偏了就打断我，重新说一遍比猜快',
]

/** 开始干活时冒工作提示的概率：其余时候说开场白 */
const WORK_TIP_CHANCE = 0.4

/** 点击时冒提示的概率：其余时候是闲聊台词 */
const TIP_CHANCE = 0.25
/** 空闲多久后主动冒一句提示 */
const IDLE_TIP_DELAY = 16000

/** 当前气泡里说的是闲聊（line）还是提示（tip），决定气泡样式 */
const speechKind = ref<'line' | 'tip'>('line')

const speech = ref('')
let speechTimer: number | undefined

/** 从台词表里随机挑一句，尽量避免与上一句重复 */
function pick(lines: string[]): string {
  if (lines.length === 0) return ''
  if (lines.length === 1) return lines[0] ?? ''
  let line = lines[Math.floor(Math.random() * lines.length)] ?? ''
  for (let attempt = 0; attempt < 3 && line === speech.value; attempt += 1) {
    line = lines[Math.floor(Math.random() * lines.length)] ?? ''
  }
  return line
}

function say(text: string, duration = 2600, kind: 'line' | 'tip' = 'line') {
  if (!text || !prefs.value.speech) return
  speechKind.value = kind
  speech.value = text
  if (speechTimer !== undefined) window.clearTimeout(speechTimer)
  speechTimer = window.setTimeout(() => {
    speech.value = ''
  }, duration)
}

/** 冒一句使用小提示（比闲聊停留久一点，给足阅读时间） */
function showTip(duration = 5200) {
  say(pick(TIP_LINES), duration, 'tip')
}

/** 右键菜单里的「说句小提示」：没开台词气泡时顺手打开 */
function tipFromMenu() {
  closeMenu()
  if (!prefs.value.speech) prefs.value = { ...prefs.value, speech: true }
  showTip()
}

/** 空闲提示的计时器：干活时不打扰，卸掉时清理 */
let idleTipTimer: number | undefined

function clearIdleTip() {
  if (idleTipTimer === undefined) return
  window.clearTimeout(idleTipTimer)
  idleTipTimer = undefined
}

function scheduleIdleTip() {
  clearIdleTip()
  if (!prefs.value.speech || prefs.value.hidden) return
  idleTipTimer = window.setTimeout(() => {
    idleTipTimer = undefined
    // 到点时正好在干活 / 已经在说话，就不插嘴了
    if (state.value !== 'idle' || speech.value) return
    showTip()
  }, IDLE_TIP_DELAY)
}

// ------------------------------------------------------------ 状态机

/** 调试用：手动锁定的状态，null 表示跟着对话走 */
const debugState = ref<PetState | null>(null)

/** 右键菜单里的调试选项：状态 + 对应的表情图 + 中文名 */
const DEBUG_OPTIONS: { state: PetState; label: string; face: PetFace }[] = [
  { state: 'idle', label: '发呆', face: 'daze' },
  { state: 'think', label: '思考', face: 'work' },
  { state: 'work', label: '干活', face: 'work' },
]

function setDebugState(value: PetState | null) {
  debugState.value = value
}

const state = computed<PetState>(() => {
  if (debugState.value) return debugState.value
  if (props.busy) return props.lastBlock === 'think' ? 'think' : 'work'
  return 'idle'
})

/** 状态 → 表情图：空闲发呆，思考与干活都用工作图 */
const face = computed<PetFace>(() => (state.value === 'idle' ? 'daze' : 'work'))

/**
 * 头顶留白：舞台是方的，图片按 contain 缩入后用底边对齐，
 * 比方形更宽的图（比如趴着的发呆图）会在舞台顶部空出一块。
 * 气泡要往下压掉这段空白，否则看起来离角色很远。
 */
const headroom = computed(() => {
  const aspect = FACE_ASPECT[face.value]
  const size = SIZE_PX[prefs.value.size]
  // 只有横图（宽 > 高）才有顶部留白
  return aspect > 1 ? size - size / aspect : 0
})

/** 本轮是否已经说过开场白：一轮里 think/work 会反复切换，不能重复喊 */
let greetedThisTurn = false
watch(
  () => props.busy,
  (now) => {
    if (!now) greetedThisTurn = false
  },
)

/** 开始干活时冒一句：开场白或一条干活时的小提示 */
watch(state, (now) => {
  if (now !== 'work' || greetedThisTurn) return
  greetedThisTurn = true
  if (Math.random() < WORK_TIP_CHANCE) say(pick(WORK_TIP_LINES), 5200, 'tip')
  else say(pick(WORK_GREETINGS), 3200)
})

/** 空闲下来就安排一句小提示；干活、收起或关掉台词气泡都不安排 */
watch([state, () => prefs.value.speech, () => prefs.value.hidden], () => {
  if (state.value === 'idle' && prefs.value.speech && !prefs.value.hidden) scheduleIdleTip()
  else clearIdleTip()
})

// ------------------------------------------------------------ 互动

const poking = ref(false)
/** 点击特效的 key：每次点击换 key，让粒子动画重新播放 */
const pokeKey = ref(0)
let pokeTimer: number | undefined

function poke() {
  poking.value = true
  pokeKey.value += 1
  if (pokeTimer !== undefined) window.clearTimeout(pokeTimer)
  pokeTimer = window.setTimeout(() => {
    poking.value = false
  }, 520)
  // 偶尔不说闲聊，换成一句小提示
  if (Math.random() < TIP_CHANCE) showTip()
  else say(pick(POKE_LINES))
}

const menuOpen = ref(false)

function closeMenu() {
  menuOpen.value = false
}

function setSize(size: PetSize) {
  prefs.value = { ...prefs.value, size }
}

function toggleSpeech() {
  const speechEnabled = !prefs.value.speech
  prefs.value = { ...prefs.value, speech: speechEnabled }
  if (!speechEnabled) speech.value = ''
  else say(pick(POKE_LINES))
}

function hidePet() {
  menuOpen.value = false
  speech.value = ''
  prefs.value = { ...prefs.value, hidden: true }
}

function recallPet() {
  prefs.value = { ...prefs.value, hidden: false }
}

// ------------------------------------------------------------ 拖拽

/** 拖拽位移（px）：相对默认贴靠位置，算好后会夹在视口内 */
interface PetOffset {
  x: number
  y: number
}

const POSITION_KEY = 'monthdev.ai.pet.position'
/** 位移超过这个距离才算拖拽，否则当作点击互动 */
const DRAG_THRESHOLD = 4

function loadOffset(): PetOffset {
  try {
    const raw = localStorage.getItem(POSITION_KEY)
    if (!raw) return { x: 0, y: 0 }
    const data = JSON.parse(raw) as Partial<PetOffset>
    return {
      x: Number.isFinite(data.x) ? Number(data.x) : 0,
      y: Number.isFinite(data.y) ? Number(data.y) : 0,
    }
  } catch {
    return { x: 0, y: 0 }
  }
}

const stageEl = ref<HTMLElement | null>(null)
/** 容器根节点，用来指向它的锚点（输入框）做尺寸观察 */
const rootEl = ref<HTMLElement | null>(null)
const offset = ref<PetOffset>(loadOffset())
const dragging = ref(false)

let dragState: {
  pointerId: number
  startX: number
  startY: number
  originX: number
  originY: number
} | null = null
/** 拖拽结束后的那次 click 不算点击互动 */
let suppressClick = false

function clampNumber(value: number, lo: number, hi: number) {
  return value < lo ? lo : value > hi ? hi : value
}

/**
 * 当前真正看得见的视口矩形。
 * 浏览器页面缩放（Ctrl +/-、捏合）时视觉视口可能比布局视口小（还能被平移），
 * 只按 window.innerWidth / innerHeight 算会把鲸鱼留在看不见的区域，所以优先用
 * visualViewport，拿不到时再退回布局视口。
 */
function viewportBox() {
  const vv = window.visualViewport
  if (!vv) return { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight }
  return { left: vv.offsetLeft, top: vv.offsetTop, width: vv.width, height: vv.height }
}

/**
 * 把位移夹在可见视口内。舞台的 getBoundingClientRect 已经包含当前位移，
 * 减掉它才是未位移时的自然位置，据此算出可移动范围。
 */
function clampOffset(next: PetOffset): PetOffset {
  const stage = stageEl.value
  if (!stage) return next
  const view = viewportBox()
  const rect = stage.getBoundingClientRect()
  const left = rect.left - offset.value.x
  const top = rect.top - offset.value.y
  const minX = view.left - left
  const maxX = view.left + view.width - (left + rect.width)
  const minY = view.top - top
  const maxY = view.top + view.height - (top + rect.height)
  return {
    x: clampNumber(next.x, Math.min(minX, maxX), Math.max(minX, maxX)),
    y: clampNumber(next.y, Math.min(minY, maxY), Math.max(minY, maxY)),
  }
}

function saveOffset() {
  try {
    localStorage.setItem(POSITION_KEY, JSON.stringify(offset.value))
  } catch {
    // 隐私模式下 localStorage 不可写，忽略即可
  }
}

function resetOffset() {
  offset.value = { x: 0, y: 0 }
  saveOffset()
}

function startDrag(event: PointerEvent) {
  const stage = stageEl.value
  if (!stage) return
  if (event.pointerType === 'mouse' && event.button !== 0) return
  dragState = {
    pointerId: event.pointerId,
    startX: event.clientX,
    startY: event.clientY,
    originX: offset.value.x,
    originY: offset.value.y,
  }
  dragging.value = false
  stage.setPointerCapture(event.pointerId)
}

function moveDrag(event: PointerEvent) {
  if (!dragState || event.pointerId !== dragState.pointerId) return
  const dx = event.clientX - dragState.startX
  const dy = event.clientY - dragState.startY
  if (!dragging.value && Math.hypot(dx, dy) < DRAG_THRESHOLD) return
  dragging.value = true
  offset.value = clampOffset({ x: dragState.originX + dx, y: dragState.originY + dy })
}

function endDrag(event: PointerEvent) {
  if (!dragState || event.pointerId !== dragState.pointerId) return
  const stage = stageEl.value
  if (stage?.hasPointerCapture(event.pointerId)) stage.releasePointerCapture(event.pointerId)
  if (dragging.value) {
    suppressClick = true
    saveOffset()
  }
  dragging.value = false
  dragState = null
}

function handleStageClick() {
  if (suppressClick) {
    suppressClick = false
    return
  }
  poke()
}

/** 双击复位：只有真的动过位置才复位，避免快速连点时误触 */
function handleStageDoubleClick() {
  if (offset.value.x === 0 && offset.value.y === 0) return
  resetOffset()
}

/** 视口变小或换了尺寸档位后，重新夹一次，别把鲸鱼留在窗外 */
function reclampOffset() {
  offset.value = clampOffset(offset.value)
}

let reclampFrame: number | undefined
/** 还要连着夹几帧 */
let reclampPasses = 0

/**
 * 需要重新夹取的各种时机都走这里。
 * 页面缩放的新布局有时在 resize 事件的下一帧才落定，所以连着夹两帧，第二帧校正。
 */
function scheduleReclamp() {
  reclampPasses = 2
  if (reclampFrame !== undefined) return
  const step = () => {
    reclampOffset()
    reclampPasses -= 1
    reclampFrame = reclampPasses > 0 ? window.requestAnimationFrame(step) : undefined
  }
  reclampFrame = window.requestAnimationFrame(step)
}

/** 锚点（输入框）被挪动时也要重新夹：拖面板宽度、拖输入框高度、切 vibe 都会动它 */
let anchorObserver: ResizeObserver | undefined

function handleKeydown(event: KeyboardEvent) {
  if (event.key !== 'Escape') return
  if (offset.value.x === 0 && offset.value.y === 0) return
  resetOffset()
}

/** 点空白处收起右键菜单 */
function handleGlobalPointerDown(event: PointerEvent) {
  if (!menuOpen.value) return
  const target = event.target as HTMLElement | null
  if (!target?.closest('.ai-pet__menu, .ai-pet__stage')) closeMenu()
}

onMounted(() => {
  window.addEventListener('pointerdown', handleGlobalPointerDown)
  // 窗口缩放 / 浏览器页面缩放
  window.addEventListener('resize', scheduleReclamp)
  // 捏合缩放与缩放手势平移：布局视口不变，但看得见的区域变了
  window.visualViewport?.addEventListener('resize', scheduleReclamp)
  window.visualViewport?.addEventListener('scroll', scheduleReclamp)
  window.addEventListener('keydown', handleKeydown)
  const anchor = rootEl.value?.parentElement
  if (anchor && typeof ResizeObserver !== 'undefined') {
    anchorObserver = new ResizeObserver(scheduleReclamp)
    anchorObserver.observe(anchor)
  }
  reclampOffset()
  // 刚打开页面就空闲时，也安排一句小提示
  if (state.value === 'idle' && prefs.value.speech && !prefs.value.hidden) scheduleIdleTip()
})

watch(
  () => prefs.value.size,
  () => nextTick(reclampOffset),
)

watch(
  () => prefs.value.hidden,
  (hidden) => {
    // 重新叫回鲸鱼时舞台刚挂上，等 DOM 更新后再夹
    if (!hidden) nextTick(reclampOffset)
  },
)

onBeforeUnmount(() => {
  window.removeEventListener('pointerdown', handleGlobalPointerDown)
  window.removeEventListener('resize', scheduleReclamp)
  window.visualViewport?.removeEventListener('resize', scheduleReclamp)
  window.visualViewport?.removeEventListener('scroll', scheduleReclamp)
  window.removeEventListener('keydown', handleKeydown)
  anchorObserver?.disconnect()
  anchorObserver = undefined
  if (reclampFrame !== undefined) window.cancelAnimationFrame(reclampFrame)
  reclampFrame = undefined
  if (speechTimer !== undefined) window.clearTimeout(speechTimer)
  if (pokeTimer !== undefined) window.clearTimeout(pokeTimer)
  clearIdleTip()
})
</script>

<template>
  <div
    ref="rootEl"
    class="ai-pet"
    :class="[
      `is-${state}`,
      { 'is-poking': poking, 'is-dragging': dragging, 'is-hidden': prefs.hidden },
    ]"
    :style="{
      '--ai-pet-size': `${SIZE_PX[prefs.size]}px`,
      '--ai-pet-sink': `${SINK_PX[prefs.size]}px`,
      '--ai-pet-headroom': `${headroom}px`,
      '--ai-pet-dx': `${offset.x}px`,
      '--ai-pet-dy': `${offset.y}px`,
    }"
  >
    <template v-if="prefs.hidden">
      <button
        type="button"
        class="ai-pet__recall"
        aria-label="叫回鲸鱼娘"
        @click="recallPet"
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path
            d="M3 13c3.4 0 5.2-2.6 7.6-2.6 2.9 0 4.6 2.9 7.2 2.9 1.3 0 2.2-.6 2.9-1.4.3 3.6-2.7 6.6-6.6 6.6-4.7 0-7.9-2.6-11.1-5.5Z"
            fill="currentColor"
          />
          <path d="M20.4 8.2c.6 1 1 2 1.1 3.1-1-.1-2-.6-2.9-1.4.6-.5 1.2-1.1 1.8-1.7Z" fill="currentColor" />
          <circle cx="8" cy="12.4" r="0.9" fill="#fff" />
        </svg>
      </button>
    </template>

    <template v-else>
      <Transition name="ai-pet-bubble">
        <div
          v-if="speech"
          class="ai-pet__speech"
          :class="{ 'is-tip': speechKind === 'tip' }"
          role="status"
        >
          <span v-if="speechKind === 'tip'" class="ai-pet__speech-tag">提示</span>{{ speech }}
        </div>
      </Transition>

      <!-- 舞台：底部按输入框上沿裁掉，形成“趴在框后面探头”的观感 -->
      <button
        ref="stageEl"
        type="button"
        class="ai-pet__stage"
        :aria-label="`桌宠鲸鱼娘，当前状态：${state}`"
        @pointerdown="startDrag"
        @pointermove="moveDrag"
        @pointerup="endDrag"
        @pointercancel="endDrag"
        @click="handleStageClick"
        @dblclick="handleStageDoubleClick"
        @contextmenu.prevent="menuOpen = !menuOpen"
      >
        <span class="ai-pet__sprite">
          <!-- 表情叠放，切换时交叉淡入，避免重排与闪烁 -->
          <img
            v-for="item in FACES"
            :key="item"
            class="ai-pet__face"
            :class="{ 'is-on': item === face }"
            :src="FACE_URL[item]"
            alt=""
            draggable="false"
            decoding="async"
          />
        </span>

        <!-- 状态粒子：思考省略号、干活星火；空闲飘 z；点击冒爱心 -->
        <span class="ai-pet__fx" aria-hidden="true">
          <template v-if="state === 'think'">
            <span v-for="i in 3" :key="`think-${i}`" class="ai-pet__dot" :style="{ '--i': i - 1 }" />
          </template>

          <template v-else-if="state === 'work'">
            <span v-for="i in 4" :key="`work-${i}`" class="ai-pet__spark" :style="{ '--i': i - 1 }" />
          </template>

          <template v-else>
            <span v-for="i in 3" :key="`zzz-${i}`" class="ai-pet__zzz" :style="{ '--i': i - 1 }">z</span>
          </template>

          <!-- 点击时冒一颗爱心 -->
          <span v-if="poking" :key="pokeKey" class="ai-pet__heart">♥</span>
        </span>
      </button>

      <div v-if="menuOpen" class="ai-pet__menu" role="menu">
        <div class="ai-pet__menu-label">大小</div>
        <div class="ai-pet__menu-row">
          <button
            v-for="item in (['sm', 'md', 'lg'] as PetSize[])"
            :key="item"
            type="button"
            class="ai-pet__menu-chip"
            :class="{ 'is-active': prefs.size === item }"
            @click="setSize(item)"
          >
            {{ item === 'sm' ? '小' : item === 'md' ? '标准' : '大' }}
          </button>
        </div>
        <button type="button" class="ai-pet__menu-item" @click="toggleSpeech">
          {{ prefs.speech ? '关闭台词气泡' : '开启台词气泡' }}
        </button>
        <button type="button" class="ai-pet__menu-item" @click="tipFromMenu">说句小提示</button>
        <button type="button" class="ai-pet__menu-item" @click="hidePet">收起成小鲸鱼</button>

        <!-- 调试区：手动锁状态，方便看各个形态；刷新页面后失效 -->
        <div class="ai-pet__menu-divider" />
        <div class="ai-pet__menu-label">
          调试 · 锁定形态{{ debugState ? '（已锁定）' : '' }}
        </div>
        <div class="ai-pet__menu-grid">
          <button
            v-for="item in DEBUG_OPTIONS"
            :key="item.state"
            type="button"
            class="ai-pet__menu-chip"
            :class="{ 'is-active': debugState === item.state }"
            :title="`${item.label}（${item.face}.png）`"
            @click="setDebugState(item.state)"
          >
            {{ item.label }}
          </button>
          <button
            type="button"
            class="ai-pet__menu-chip"
            :class="{ 'is-active': debugState === null }"
            title="不锁定，跟着对话自动切换"
            @click="setDebugState(null)"
          >
            自动
          </button>
        </div>
      </div>
    </template>
  </div>
</template>

<style scoped>
.ai-pet {
  /* 气泡最大宽度，同时决定容器宽度，让气泡与角色始终左对齐且角色不随气泡长短飘逸 */
  --ai-pet-bubble-max: 200px;
  position: absolute;
  /*
   * 容器右边缘到输入框右边缘的距离。角色是左对齐的，
   * 所以角色左边缘 = right + 容器宽度（200px）；想整体左右挪就改这个值，
   * 越小越靠右。
   */
  right: -12px;
  /*
   * --ai-pet-sink（往下沉多少、好让角色压住输入框上边框）由脚本里的
   * SINK_PX 按尺寸档位分别给出，不在 CSS 里写死。
   */
  bottom: calc(100% - var(--ai-pet-sink));
  z-index: 3;
  width: max(var(--ai-pet-size), var(--ai-pet-bubble-max));
  display: flex;
  flex-direction: column;
  /* 气泡、角色、右键菜单全部左对齐 */
  align-items: flex-start;
  /* 容器本身不接收事件，避免挡住消息操作条的点击 */
  pointer-events: none;
  /* 拖拽位移：默认贴在输入框右上角，偏移量由脚本里的 offset 给出 */
  transform: translate3d(var(--ai-pet-dx, 0px), var(--ai-pet-dy, 0px), 0);
}

.ai-pet.is-dragging {
  user-select: none;
}

.ai-pet__stage {
  position: relative;
  display: block;
  width: var(--ai-pet-size);
  height: var(--ai-pet-size);
  padding: 0;
  border: 0;
  background: transparent;
  cursor: grab;
  /* 拖拽时不让浏览器把手势当成滚动 */
  touch-action: none;
  pointer-events: auto;
  animation: ai-pet-enter 320ms cubic-bezier(0.34, 1.4, 0.64, 1) both;
}

.ai-pet.is-dragging .ai-pet__stage {
  cursor: grabbing;
}

.ai-pet__sprite {
  position: absolute;
  inset: 0;
  display: block;
  transform-origin: 50% 100%;
  will-change: transform;
  filter: drop-shadow(0 2px 3px rgb(15 17 21 / 16%));
  transition: filter 400ms ease;
}

/*
 * 表情图叠放，切换时交叉淡入，避免重排与闪烁。
 * 非方形图会等比缩进方形的舞台，用 bottom 对齐让脚底始终落在底边，
 * 换成不同长宽比的图时人物不会上下跳动。
 */
.ai-pet__face {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: contain;
  object-position: center bottom;
  opacity: 0;
  transform: scale(0.96);
  transition:
    opacity 260ms ease,
    transform 320ms cubic-bezier(0.34, 1.4, 0.64, 1);
  pointer-events: none;
  user-select: none;
}

.ai-pet__face.is-on {
  opacity: 1;
  transform: scale(1);
}

/* ------------------------------------------------------------ 状态动作 */

/* 空闲：缓慢呼吸 + 轻微摇摆 */
.ai-pet.is-idle .ai-pet__sprite {
  animation: ai-pet-breathe 4.6s ease-in-out infinite;
}

/* 思考：小幅下沉，配合右上角省略号 */
.ai-pet.is-think .ai-pet__sprite {
  animation: ai-pet-ponder 3.6s ease-in-out infinite;
}

/* 干活：快速点头式起伏 */
.ai-pet.is-work .ai-pet__sprite {
  animation: ai-pet-nod 0.86s ease-in-out infinite;
}

/* 点击：挤压回弹 */
.ai-pet.is-poking .ai-pet__sprite {
  animation: ai-pet-squash 0.5s cubic-bezier(0.3, 1.5, 0.6, 1);
}

@keyframes ai-pet-enter {
  from {
    opacity: 0;
    transform: translateY(10px) scale(0.9);
  }
  to {
    opacity: 1;
    transform: translateY(0) scale(1);
  }
}

@keyframes ai-pet-breathe {
  0%,
  100% {
    transform: translateY(0) scale(1, 1);
  }
  50% {
    transform: translateY(-1px) scale(1.014, 1.026);
  }
}

@keyframes ai-pet-ponder {
  0%,
  100% {
    transform: rotate(-1.4deg) translateY(0);
  }
  50% {
    transform: rotate(1.4deg) translateY(2px);
  }
}

@keyframes ai-pet-nod {
  0%,
  100% {
    transform: translateY(0) scale(1, 1);
  }
  50% {
    transform: translateY(-4px) scale(0.99, 1.03);
  }
}

@keyframes ai-pet-squash {
  0% {
    transform: scale(1, 1);
  }
  35% {
    transform: scale(1.1, 0.86);
  }
  70% {
    transform: scale(0.96, 1.06);
  }
  100% {
    transform: scale(1, 1);
  }
}

/* ------------------------------------------------------------ 状态粒子 */

.ai-pet__fx {
  position: absolute;
  inset: 0;
  display: block;
  pointer-events: none;
}

/* 思考省略号：右上角三个点 */
.ai-pet__dot {
  position: absolute;
  top: 12%;
  left: calc(62% + var(--i) * 7%);
  width: 4px;
  height: 4px;
  border-radius: 50%;
  background: var(--accent);
  box-shadow: 0 0 0 1px var(--surface);
  animation: ai-pet-dot 1.1s ease-in-out infinite;
  animation-delay: calc(var(--i) * 0.16s);
}

@keyframes ai-pet-dot {
  0%,
  100% {
    opacity: 0.25;
    transform: translateY(1px);
  }
  50% {
    opacity: 1;
    transform: translateY(-3px);
  }
}

/* 干活：头部右上方冒小星火 */
.ai-pet__spark {
  position: absolute;
  top: 18%;
  left: calc(66% + var(--i) * 4%);
  width: 3px;
  height: 3px;
  border-radius: 50%;
  background: var(--warning);
  opacity: 0;
  animation: ai-pet-spark 1.2s ease-out infinite;
  animation-delay: calc(var(--i) * 0.26s);
}

@keyframes ai-pet-spark {
  0% {
    opacity: 0;
    transform: translateY(6px) scale(0.6);
  }
  30% {
    opacity: 1;
  }
  100% {
    opacity: 0;
    transform: translateY(-14px) scale(1.1);
  }
}

/* 被戳时冒一颗爱心：向上飘并淡出 */
.ai-pet__heart {
  position: absolute;
  top: 30%;
  left: 70%;
  color: #ff7d95;
  font-size: 12px;
  line-height: 1;
  opacity: 0;
  animation: ai-pet-float 900ms ease-out both;
}

@keyframes ai-pet-float {
  0% {
    opacity: 0;
    transform: translateY(4px) scale(0.7);
  }
  25% {
    opacity: 1;
  }
  100% {
    opacity: 0;
    transform: translateY(-18px) scale(1.1);
  }
}

/* 空闲：慢慢飘起的 z */
.ai-pet__zzz {
  position: absolute;
  top: 26%;
  left: calc(66% + var(--i) * 6%);
  color: var(--text-subtle);
  font-size: calc(8px + var(--i) * 2px);
  font-weight: 600;
  line-height: 1;
  opacity: 0;
  animation: ai-pet-zzz 3.4s ease-out infinite;
  animation-delay: calc(var(--i) * 1.1s);
}

@keyframes ai-pet-zzz {
  0% {
    opacity: 0;
    transform: translate(0, 6px) rotate(-8deg);
  }
  25% {
    opacity: 0.9;
  }
  100% {
    opacity: 0;
    transform: translate(7px, -16px) rotate(8deg);
  }
}

/* ------------------------------------------------------------ 台词气泡 */

.ai-pet__speech {
  position: relative;
  max-width: var(--ai-pet-bubble-max);
  /* 给下方的小尖角留出 9px，再减掉图片顶部的空白（见 headroom）：
   * 横图在舞台顶部本来就有一段透明留白，气泡要往下压，否则离角色很远。
   * 减完可能为负，负 margin 会把气泡拉进舞台的空白区，正是要的效果。
   */
  margin-bottom: calc(9px - var(--ai-pet-headroom, 0px));
  padding: 5px 11px;
  border: 0;
  border-radius: 12px;
  /* 蓝色气泡：比原先的白底描边更显眼 */
  background: linear-gradient(180deg, var(--accent-hover), var(--accent));
  box-shadow: 0 4px 12px -4px rgb(37 99 235 / 45%);
  color: #fff;
  font-size: 11px;
  font-weight: 500;
  line-height: 1.5;
  white-space: nowrap;
  pointer-events: none;
}

/* 气泡尖角指向下方的鲸鱼娘（靠左，对着角色头部） */
.ai-pet__speech::after {
  content: '';
  position: absolute;
  left: 22px;
  bottom: -3px;
  width: 9px;
  height: 9px;
  border-radius: 2px;
  background: var(--accent);
  transform: rotate(45deg);
}

/* 提示气泡：白底描边 + 自动换行，和闲聊的蓝色气泡区分开 */
.ai-pet__speech.is-tip {
  padding: 6px 9px;
  border: 1px solid var(--accent);
  border-radius: 10px;
  background: var(--surface);
  box-shadow: 0 4px 14px -6px rgb(15 17 21 / 26%);
  color: var(--text);
  line-height: 1.5;
  white-space: normal;
  word-break: break-word;
}

.ai-pet__speech.is-tip::after {
  border-right: 1px solid var(--accent);
  border-bottom: 1px solid var(--accent);
  background: var(--surface);
}

.ai-pet__speech-tag {
  display: inline-block;
  margin-right: 5px;
  padding: 0 4px;
  border-radius: 3px;
  background: color-mix(in srgb, var(--accent) 16%, transparent);
  color: var(--accent);
  font-size: 10px;
  font-weight: 600;
  line-height: 1.6;
}

.ai-pet-bubble-enter-active,
.ai-pet-bubble-leave-active {
  transition:
    opacity 160ms ease,
    transform 160ms ease;
}

.ai-pet-bubble-enter-from,
.ai-pet-bubble-leave-to {
  opacity: 0;
  transform: translateY(4px) scale(0.96);
}

/* ------------------------------------------------------------ 右键菜单 */

.ai-pet__menu {
  position: absolute;
  left: 0;
  bottom: calc(100% + 6px);
  z-index: 4;
  min-width: 128px;
  padding: 6px;
  border: 1px solid var(--border);
  border-radius: 10px;
  background: var(--surface);
  box-shadow: 0 8px 24px rgb(15 17 21 / 16%);
  pointer-events: auto;
}

.ai-pet__menu-label {
  padding: 2px 4px 4px;
  color: var(--text-subtle);
  font-size: 10px;
}

.ai-pet__menu-row {
  display: flex;
  gap: 4px;
  padding: 0 2px 4px;
}

/* 调试区：一排三个，换行排布 */
.ai-pet__menu-grid {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 4px;
  padding: 0 2px 2px;
}

.ai-pet__menu-divider {
  height: 1px;
  margin: 5px 4px;
  background: var(--border);
}

.ai-pet__menu-chip {
  flex: 1;
  padding: 3px 0;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: transparent;
  color: var(--text);
  font-size: 11px;
  cursor: pointer;
}

.ai-pet__menu-chip:hover {
  background: var(--surface-hover);
}

.ai-pet__menu-chip.is-active {
  border-color: var(--accent);
  background: var(--accent-soft);
  color: var(--accent-text);
}

.ai-pet__menu-item {
  display: block;
  width: 100%;
  padding: 5px 6px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--text);
  font-size: 11px;
  text-align: left;
  cursor: pointer;
}

.ai-pet__menu-item:hover {
  background: var(--surface-hover);
}

/* ------------------------------------------------------------ 收起后的小按钮 */

.ai-pet__recall {
  /* 收起后的小按钮仍然贴右，不跟着左对齐跑掉 */
  align-self: flex-end;
  display: grid;
  place-items: center;
  width: 26px;
  height: 26px;
  padding: 0;
  border: 1px solid var(--border);
  border-radius: 50%;
  background: var(--surface);
  color: var(--accent);
  cursor: pointer;
  pointer-events: auto;
  transition:
    background-color 150ms ease,
    border-color 150ms ease;
}

.ai-pet__recall:hover {
  border-color: var(--border-strong);
  background: var(--surface-hover);
}

.ai-pet__recall svg {
  width: 16px;
  height: 16px;
}

/* ------------------------------------------------------------ 无障碍降级 */

@media (prefers-reduced-motion: reduce) {
  .ai-pet__stage,
  .ai-pet__sprite,
  .ai-pet__dot,
  .ai-pet__spark,
  .ai-pet__heart,
  .ai-pet__zzz {
    animation: none !important;
  }

  .ai-pet__fx {
    display: none;
  }
}
</style>
