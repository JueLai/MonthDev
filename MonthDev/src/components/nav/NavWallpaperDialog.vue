<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { Image as ImageIcon, RotateCcw, Upload } from 'lucide-vue-next'
import UiButton from '../ui/UiButton.vue'
import UiDialog from '../ui/UiDialog.vue'
import UiInput from '../ui/UiInput.vue'
import { useNavStore } from '../../stores/nav'
import { useToastStore } from '../../stores/toast'

const props = defineProps<{ visible: boolean }>()

const emit = defineEmits<{
  (e: 'update:visible', value: boolean): void
}>()

const nav = useNavStore()
const toast = useToastStore()

const fileInput = ref<HTMLInputElement | null>(null)
const urlInput = ref('')
const busy = ref(false)
const error = ref('')

/** 本地图片存在 IndexedDB，不走 URL 输入框 */
const isLocal = computed(() => nav.wallpaper.kind === 'file')
/** 当前用的就是内置默认壁纸 */
const isDefault = computed(() => nav.wallpaper.kind === 'builtin')
const preview = computed(() => nav.wallpaperSrc)
/** 模板里直接读 store 的嵌套字段会丢类型，先算好百分比 */
const dimPercent = computed(() => Math.round(nav.wallpaper.dim * 100))
const blurPx = computed(() => Math.round(nav.wallpaper.blur))
const scrimStyle = computed(() => ({ background: `rgba(0, 0, 0, ${nav.wallpaper.dim})` }))

watch(
  () => props.visible,
  (visible) => {
    if (!visible) return
    error.value = ''
    urlInput.value = isLocal.value ? '' : nav.wallpaper.url
  },
)

function close(): void {
  emit('update:visible', false)
}

function pickFile(): void {
  fileInput.value?.click()
}

async function handleFile(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return

  busy.value = true
  error.value = ''
  try {
    // 原图直接存进 IndexedDB，不压缩不改分辨率，4K 壁纸也能按原尺寸铺开
    await nav.setWallpaperFile(file)
    urlInput.value = ''
    toast.success('壁纸已更新')
  } catch (err) {
    error.value = err instanceof Error ? err.message : '图片读取失败'
  } finally {
    busy.value = false
  }
}

function applyUrl(): void {
  const value = urlInput.value.trim()
  if (!value) {
    error.value = '请输入图片地址'
    return
  }
  if (!/^https?:\/\//i.test(value)) {
    error.value = '请输入以 http(s):// 开头的图片地址'
    return
  }
  error.value = ''
  nav.setWallpaperUrl(value)
  toast.success('壁纸已更新')
}

function resetWallpaper(): void {
  nav.resetWallpaper()
  urlInput.value = ''
  error.value = ''
  toast.info('已恢复默认壁纸')
}

function updateDim(event: Event): void {
  const value = Number((event.target as HTMLInputElement).value)
  nav.tuneWallpaper(value / 100, nav.wallpaper.blur)
}

function updateBlur(event: Event): void {
  const value = Number((event.target as HTMLInputElement).value)
  nav.tuneWallpaper(nav.wallpaper.dim, value)
}
</script>

<template>
  <UiDialog
    :visible="visible"
    title="设置壁纸"
    :icon="ImageIcon"
    :width="440"
    @update:visible="emit('update:visible', $event)"
  >
    <div class="wp-dialog">
      <div class="wp-dialog__preview" :class="{ 'is-empty': !preview }">
        <img v-if="preview" :src="preview" alt="" class="wp-dialog__thumb" />
        <span v-else class="wp-dialog__placeholder">还没有壁纸</span>
        <!-- 只作用于导航页：遮罩与模糊按当前参数实时预览 -->
        <span v-if="preview" class="wp-dialog__scrim" :style="scrimStyle" />
      </div>

      <div class="wp-dialog__row">
        <UiButton variant="secondary" :loading="busy" @click="pickFile">
          <Upload :size="14" />
          选择本地图片
        </UiButton>
        <UiButton v-if="!isDefault" variant="secondary" @click="resetWallpaper">
          <RotateCcw :size="14" />
          恢复默认壁纸
        </UiButton>
        <input
          ref="fileInput"
          class="wp-dialog__file"
          type="file"
          accept="image/*"
          @change="handleFile"
        />
      </div>

      <label class="wp-dialog__field">
        <span class="wp-dialog__label">或者填图片地址</span>
        <UiInput
          v-model="urlInput"
          placeholder="https://example.com/wallpaper.jpg"
          @keydown.enter="applyUrl"
        />
      </label>
      <UiButton variant="secondary" size="sm" @click="applyUrl">使用这个地址</UiButton>

      <div class="wp-dialog__field">
        <span class="wp-dialog__label">
          遮罩 <em>{{ dimPercent }}%</em>
        </span>
        <input
          class="wp-dialog__range"
          type="range"
          min="0"
          max="85"
          :value="dimPercent"
          aria-label="壁纸遮罩强度"
          @input="updateDim"
        />
        <span class="wp-dialog__hint">数值越大壁纸越淡，文字越清楚</span>
      </div>

      <div class="wp-dialog__field">
        <span class="wp-dialog__label">
          模糊 <em>{{ blurPx }} px</em>
        </span>
        <input
          class="wp-dialog__range"
          type="range"
          min="0"
          max="20"
          :value="blurPx"
          aria-label="壁纸模糊半径"
          @input="updateBlur"
        />
      </div>

      <p v-if="error" class="wp-dialog__error">{{ error }}</p>
      <p class="wp-dialog__note">
        默认壁纸跟随程序内置；自定义壁纸只保存在本机浏览器，且只作用于导航页。
      </p>
    </div>

    <template #actions>
      <UiButton variant="primary" @click="close">完成</UiButton>
    </template>
  </UiDialog>
</template>

<style scoped>
.wp-dialog {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.wp-dialog__preview {
  position: relative;
  height: 130px;
  overflow: hidden;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--surface-muted);
  display: flex;
  align-items: center;
  justify-content: center;
}

.wp-dialog__thumb {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.wp-dialog__scrim {
  position: absolute;
  inset: 0;
  pointer-events: none;
}

.wp-dialog__placeholder {
  color: var(--text-subtle);
  font-size: 12px;
}

.wp-dialog__row {
  display: flex;
  align-items: center;
  gap: 8px;
}

.wp-dialog__file {
  display: none;
}

.wp-dialog__field {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.wp-dialog__label {
  display: flex;
  align-items: center;
  justify-content: space-between;
  color: var(--text-muted);
  font-size: 12px;
  font-weight: 500;
}

.wp-dialog__label em {
  color: var(--text);
  font-style: normal;
  font-variant-numeric: tabular-nums;
}

.wp-dialog__hint {
  color: var(--text-subtle);
  font-size: 11px;
}

.wp-dialog__range {
  width: 100%;
  accent-color: var(--accent);
}

.wp-dialog__error {
  color: var(--danger);
  font-size: 12px;
}

.wp-dialog__note {
  color: var(--text-subtle);
  font-size: 11px;
}
</style>
