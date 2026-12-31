<script setup lang="ts">
import { computed, ref } from 'vue'
import { Eye, EyeOff, KeyRound, Pin, Search, Sparkles } from 'lucide-vue-next'
import UiDialog from '../ui/UiDialog.vue'
import type { AiChatSkill } from '../../api/aiChat'
import { useSkillPrefsStore, type SkillState } from '../../stores/skillPrefs'

/**
 * 技能管理：斜杠菜单只放常用技能，长尾在这里收起来。
 *
 * 三种状态（点一下循环切换）：显示 → 仅手敲（不进菜单，敲完整 /slash 才出现）→ 隐藏（连手敲也不执行）。
 * 另可置顶（排在菜单最前）。偏好写 app_settings 的 ai.skill_prefs，与 localStorage 双写。
 */
const props = defineProps<{ visible: boolean; skills: AiChatSkill[] }>()
const emit = defineEmits<{ (e: 'update:visible', value: boolean): void }>()

const prefStore = useSkillPrefsStore()
const query = ref('')

/** 菜单里的三种状态：循环顺序 显示 → 仅手敲 → 隐藏 */
const STATES: SkillState[] = ['on', 'typed', 'off']
const STATE_LABEL: Record<SkillState, string> = { on: '显示', typed: '仅手敲', off: '隐藏' }
const STATE_TITLE: Record<SkillState, string> = {
  on: '在斜杠菜单里显示（点一下改为仅手敲）',
  typed: '不进斜杠菜单，敲完整 /slash 才出现（点一下改为隐藏）',
  off: '完全隐藏，敲 /slash 也不执行（点一下恢复显示）',
}

const rows = computed(() => {
  const keyword = query.value.trim().toLowerCase()
  return props.skills
    .filter((skill) => {
      if (!keyword) return true
      return (
        skill.slash.toLowerCase().includes(keyword) ||
        skill.name.toLowerCase().includes(keyword) ||
        skill.description.toLowerCase().includes(keyword)
      )
    })
    .map((skill) => ({
      skill,
      state: prefStore.stateOf(skill.id),
      pinned: prefStore.isPinned(skill.id),
    }))
})

const hiddenCount = computed(() => prefStore.prefs.hidden.length)
const typedCount = computed(() => prefStore.prefs.typedOnly.length)

function cycleState(skill: AiChatSkill) {
  const current = prefStore.stateOf(skill.id)
  const next = STATES[(STATES.indexOf(current) + 1) % STATES.length] ?? 'on'
  prefStore.setState(skill.id, next)
}
</script>

<template>
  <UiDialog
    :visible="visible"
    title="管理技能"
    :icon="Sparkles"
    :width="620"
    @update:visible="emit('update:visible', $event)"
  >
    <div class="skill-manager">
      <div class="skill-manager__toolbar">
        <label class="skill-manager__search">
          <Search :size="13" />
          <input v-model="query" type="text" placeholder="按名称、斜杠或说明筛选" />
        </label>
        <span class="skill-manager__summary">
          共 {{ skills.length }} 个 · 仅手敲 {{ typedCount }} · 隐藏 {{ hiddenCount }}
        </span>
      </div>

      <div class="skill-manager__list">
        <div v-for="row in rows" :key="row.skill.id" class="skill-manager__row">
          <div class="skill-manager__main">
            <span class="skill-manager__name">
              {{ row.skill.name }}
              <span class="skill-manager__slash">/{{ row.skill.slash }}</span>
              <span v-if="row.skill.source === 'builtin'" class="skill-manager__badge">内置</span>
            </span>
            <span class="skill-manager__desc">{{ row.skill.description }}</span>
          </div>
          <button
            type="button"
            class="skill-manager__state"
            :class="`is-${row.state}`"
            :title="STATE_TITLE[row.state]"
            @click="cycleState(row.skill)"
          >
            <component
              :is="row.state === 'on' ? Eye : row.state === 'typed' ? KeyRound : EyeOff"
              :size="12"
            />
            {{ STATE_LABEL[row.state] }}
          </button>
          <button
            type="button"
            class="skill-manager__pin"
            :class="{ 'is-pinned': row.pinned }"
            :disabled="row.state === 'off'"
            :title="row.pinned ? '取消置顶' : '置顶到斜杠菜单最前'"
            @click="prefStore.togglePin(row.skill.id)"
          >
            <Pin :size="12" />
          </button>
        </div>
        <p v-if="!rows.length" class="skill-manager__empty">没有匹配的技能</p>
      </div>

      <p class="skill-manager__hint">
        偏好保存在后端设置里，对所有项目生效；隐藏的技能也不会出现在 AI 的「可用技能」清单里。
      </p>
    </div>
  </UiDialog>
</template>

<style scoped>
.skill-manager {
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-height: 0;
}

.skill-manager__toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.skill-manager__search {
  display: flex;
  align-items: center;
  gap: 6px;
  flex: 1;
  height: 28px;
  padding: 0 8px;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--surface-muted);
  color: var(--text-subtle);
}

.skill-manager__search input {
  flex: 1;
  min-width: 0;
  border: none;
  outline: none;
  background: transparent;
  color: var(--text);
  font-size: 12px;
}

.skill-manager__summary {
  color: var(--text-subtle);
  font-size: 11px;
  white-space: nowrap;
}

.skill-manager__list {
  display: flex;
  flex-direction: column;
  gap: 2px;
  max-height: 320px;
  overflow-y: auto;
  border: 1px solid var(--border);
  border-radius: 8px;
  padding: 4px;
  background: var(--surface-muted);
}

.skill-manager__row {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 8px;
  border-radius: 6px;
}

.skill-manager__row:hover {
  background: var(--surface-hover);
}

.skill-manager__main {
  display: flex;
  flex-direction: column;
  gap: 2px;
  flex: 1;
  min-width: 0;
}

.skill-manager__name {
  display: flex;
  align-items: center;
  gap: 6px;
  color: var(--text);
  font-size: 12px;
  font-weight: 500;
}

.skill-manager__slash {
  color: var(--text-subtle);
  font-family: var(--font-mono, monospace);
  font-weight: 400;
}

.skill-manager__badge {
  padding: 0 4px;
  border-radius: 4px;
  background: var(--surface-active, var(--surface-hover));
  color: var(--text-subtle);
  font-size: 10px;
  font-weight: 400;
}

.skill-manager__desc {
  overflow: hidden;
  color: var(--text-subtle);
  font-size: 11px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.skill-manager__state {
  display: flex;
  align-items: center;
  gap: 4px;
  height: 24px;
  padding: 0 8px;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: transparent;
  color: var(--text-subtle);
  font-size: 11px;
  cursor: pointer;
}

.skill-manager__state:hover {
  border-color: var(--accent);
  color: var(--text);
}

.skill-manager__state.is-typed {
  color: var(--accent);
}

.skill-manager__state.is-off {
  color: var(--text-faint, var(--text-subtle));
  opacity: 0.75;
}

.skill-manager__pin {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  padding: 0;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--text-subtle);
  cursor: pointer;
}

.skill-manager__pin:hover:not(:disabled) {
  background: var(--surface-active, var(--surface-hover));
  color: var(--text);
}

.skill-manager__pin.is-pinned {
  color: var(--accent);
}

.skill-manager__pin:disabled {
  opacity: 0.35;
  cursor: default;
}

.skill-manager__empty {
  padding: 12px;
  color: var(--text-subtle);
  font-size: 12px;
  text-align: center;
}

.skill-manager__hint {
  color: var(--text-subtle);
  font-size: 11px;
  line-height: 1.6;
}
</style>
