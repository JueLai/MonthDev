<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { CircleAlert } from 'lucide-vue-next'
import UiAvatar from '../ui/UiAvatar.vue'
import UiButton from '../ui/UiButton.vue'
import UiFile from '../ui/UiFile.vue'
import UiInput from '../ui/UiInput.vue'
import UiTextarea from '../ui/UiTextarea.vue'
import { useWorkspaceStore } from '../../stores/workspace'

/**
 * 工作区作用域的「项目基本信息」页：项目名称 / Logo / 描述。
 *
 * 取代原来的 ProjectSettingsDialog（弹窗退役）：逻辑原样搬过来，只是承载从弹窗换成了设置面板里的一页，
 * 保存走 workspace store（成功后就地替换项目列表里的那一项，顶栏项目名与 Logo 跟着刷新）。
 * 这三项是「草稿 + 显式保存」的形态，所以不进 fields.ts 的 schema。
 */

const props = defineProps<{ projectId: string }>()

const store = useWorkspaceStore()

const project = computed(() => store.projectById(props.projectId) ?? null)
const nameValue = ref('')
const descriptionValue = ref('')
const picked = ref<File[]>([])
const busy = computed(() => store.savingLogo || store.savingProject)
const errorMessage = computed(() => store.error)
/** 内置自身项目名称固定，只能改描述与 Logo */
const nameFixed = computed(() => project.value?.source.type === 'self')

const dirty = computed(() => {
  const current = project.value
  if (!current) return false
  return (
    nameValue.value.trim() !== current.name ||
    descriptionValue.value.trim() !== current.description ||
    picked.value.length > 0
  )
})

const canSubmit = computed(() => Boolean(nameValue.value.trim()) && dirty.value && !busy.value)

/** 从 store 里回填表单（首次进入、切换项目、保存成功后） */
function reset(): void {
  nameValue.value = project.value?.name ?? ''
  descriptionValue.value = project.value?.description ?? ''
  picked.value = []
}

// 只在项目本身换了时回填：改 logo 等操作会替换 store 里的项目对象，不能把用户填的字抹了
watch(() => project.value?.id, reset, { immediate: true })

// 项目列表还没拉过（例如从直达链接进来）时先拉一次，否则页面会显示找不到项目
onMounted(() => {
  if (!project.value) void store.loadProjects()
})

async function submit(): Promise<void> {
  const current = project.value
  if (!current || !canSubmit.value) return

  const name = nameValue.value.trim()
  const description = descriptionValue.value.trim()
  const patch: { name?: string; description?: string } = {}
  if (name !== current.name) patch.name = name
  if (description !== current.description) patch.description = description

  let target = current
  if (Object.keys(patch).length) {
    const updated = await store.updateProject(current.id, patch)
    if (!updated) return
    target = updated
  }

  const file = picked.value[0]
  if (file) {
    const updated = await store.uploadLogo(target.id, file)
    if (!updated) return
  }

  // 保存成功后以库里的值为准（去掉首尾空白、清空已选文件）
  reset()
}
</script>

<template>
  <div class="pbasic">
    <div v-if="!project" class="pbasic__empty">找不到这个项目：{{ projectId }}</div>

    <template v-else>
      <div class="pbasic__row">
        <span class="pbasic__title">项目名称</span>
        <p class="pbasic__desc">
          显示在顶栏最左侧与项目列表里。
          <template v-if="nameFixed">内置自身项目名称固定，可修改描述与 Logo。</template>
        </p>
        <UiInput v-model="nameValue" placeholder="请输入项目名称" :disabled="busy || nameFixed" />
      </div>

      <div class="pbasic__row">
        <span class="pbasic__title">项目 Logo</span>
        <p class="pbasic__desc">项目在顶栏与项目列表里的图标，留空则用 MonthDev 的图标兜底。</p>
        <div class="pbasic__logo">
          <UiAvatar
            :src="project.logo_url"
            :name="nameValue || project.name"
            :size="56"
          />
          <div class="pbasic__logo-side">
            <UiFile
              v-model="picked"
              accept="image/png,image/jpeg,image/gif,image/webp"
              :disabled="busy"
            />
            <UiButton
              v-if="
                project.logo_url &&
                (project.source.type !== 'self' || project.logo_url.startsWith('/api/'))
              "
              variant="ghost"
              size="sm"
              :disabled="busy"
              @click="store.removeLogo(project.id)"
            >
              移除当前 Logo
            </UiButton>
          </div>
        </div>
      </div>

      <div class="pbasic__row">
        <span class="pbasic__title">项目描述</span>
        <p class="pbasic__desc">一句话说明这个项目做什么，显示在控制台的「项目信息」卡片里。</p>
        <UiTextarea
          v-model="descriptionValue"
          :rows="3"
          placeholder="请输入项目描述"
          :disabled="busy"
        />
      </div>

      <p v-if="errorMessage" class="pbasic__error">
        <CircleAlert :size="13" />
        <span>{{ errorMessage }}</span>
      </p>

      <div class="pbasic__actions">
        <UiButton
          variant="primary"
          :loading="busy"
          :disabled="!canSubmit"
          @click="submit"
        >
          {{ busy ? '保存中…' : '保存' }}
        </UiButton>
        <UiButton variant="ghost" :disabled="busy || !dirty" @click="reset">还原</UiButton>
        <span class="pbasic__note">修改在这三项都保存成功后生效。</span>
      </div>
    </template>
  </div>
</template>

<style scoped>
.pbasic {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.pbasic__empty {
  color: var(--text-subtle);
  font-size: 13px;
}

/* 每项一行：标题 / 说明 / 控件，与 SettingsField 的版式保持一致 */
.pbasic__row {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 12px 0 12px 16px;
}

.pbasic__row + .pbasic__row {
  border-top: 1px solid var(--border);
}

.pbasic__title {
  color: var(--text);
  font-size: 13px;
  font-weight: 500;
  line-height: 1.4;
}

.pbasic__desc {
  max-width: 660px;
  margin: 0;
  color: var(--text-subtle);
  font-size: 12px;
  line-height: 1.55;
}

.pbasic__logo {
  display: flex;
  align-items: flex-start;
  gap: 14px;
}

.pbasic__logo-side {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 6px;
  min-width: 0;
}

.pbasic__error {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  margin: 8px 0 0 16px;
  color: var(--danger);
  font-size: 12px;
  line-height: 1.5;
}

.pbasic__actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
  margin-top: 8px;
  padding-left: 16px;
}

.pbasic__note {
  color: var(--text-subtle);
  font-size: 11px;
}
</style>
