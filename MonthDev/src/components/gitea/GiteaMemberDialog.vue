<script setup lang="ts">
import { ref, watch } from 'vue'
import { UserPlus } from 'lucide-vue-next'
import UiAvatar from '../ui/UiAvatar.vue'
import UiButton from '../ui/UiButton.vue'
import UiDialog from '../ui/UiDialog.vue'
import UiSearch from '../ui/UiSearch.vue'
import UiSelect from '../ui/UiSelect.vue'
import { getErrorMessage } from '../../api/client'
import { addGiteaCollaborator, searchGiteaUsers, type GiteaUserOption } from '../../api/gitea'
import { useToastStore } from '../../stores/toast'

const props = defineProps<{
  visible: boolean
  instance: string
  owner: string
  repo: string
}>()

const emit = defineEmits<{
  (event: 'update:visible', value: boolean): void
  (event: 'changed'): void
}>()

const permissionOptions = [
  { label: '只读', value: 'read' },
  { label: '写入', value: 'write' },
  { label: '管理员', value: 'admin' },
]

const toast = useToastStore()

const keyword = ref('')
const results = ref<GiteaUserOption[]>([])
const searching = ref(false)
const selected = ref<GiteaUserOption | null>(null)
const permission = ref('write')
const busy = ref(false)
const error = ref('')

/** 输入停顿后再搜，避免每敲一个字都打远端。 */
let timer: ReturnType<typeof setTimeout> | null = null

function stopTimer() {
  if (timer) {
    clearTimeout(timer)
    timer = null
  }
}

async function search(text: string) {
  const query = text.trim()
  if (!query) {
    results.value = []
    searching.value = false
    return
  }

  searching.value = true
  try {
    results.value = await searchGiteaUsers(props.instance, query)
  } catch (err) {
    results.value = []
    error.value = getErrorMessage(err)
  } finally {
    searching.value = false
  }
}

watch(keyword, (value) => {
  stopTimer()
  error.value = ''
  if (selected.value && value !== selected.value.login) selected.value = null
  timer = setTimeout(() => void search(value), 300)
})

watch(
  () => props.visible,
  (visible) => {
    if (!visible) {
      stopTimer()
      return
    }
    keyword.value = ''
    results.value = []
    selected.value = null
    permission.value = 'write'
    error.value = ''
  },
)

function pick(user: GiteaUserOption) {
  selected.value = user
  keyword.value = user.login
  error.value = ''
}

async function save() {
  if (!selected.value || busy.value) return
  busy.value = true
  error.value = ''
  try {
    await addGiteaCollaborator(props.instance, props.owner, props.repo, {
      login: selected.value.login,
      permission: permission.value,
    })
    toast.success(`已将 ${selected.value.login} 添加为成员`)
    emit('changed')
    emit('update:visible', false)
  } catch (err) {
    error.value = getErrorMessage(err)
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <UiDialog
    :visible="visible"
    title="添加成员"
    :icon="UserPlus"
    :width="440"
    @update:visible="emit('update:visible', $event)"
  >
    <div class="member-form">
      <div class="member-form__row">
        <span class="member-form__label">用户</span>
        <UiSearch v-model="keyword" placeholder="搜索 Gitea 用户名或邮箱" />
      </div>

      <div class="member-form__results">
        <p v-if="searching" class="member-form__state">搜索中…</p>
        <p v-else-if="!keyword.trim()" class="member-form__state">输入用户名或邮箱后选择用户</p>
        <p v-else-if="!results.length" class="member-form__state">没有匹配的用户</p>
        <template v-else>
          <button
            v-for="user in results"
            :key="user.login"
            type="button"
            class="member-form__user"
            :class="{ 'is-selected': selected?.login === user.login }"
            @click="pick(user)"
          >
            <UiAvatar :src="user.avatar_url" :name="user.full_name || user.login" :size="26" />
            <span class="member-form__person">
              <span class="member-form__name">{{ user.full_name || user.login }}</span>
              <span class="member-form__login">@{{ user.login }}</span>
            </span>
            <span v-if="user.email" class="member-form__email">{{ user.email }}</span>
          </button>
        </template>
      </div>

      <div class="member-form__row">
        <span class="member-form__label">权限</span>
        <UiSelect v-model="permission" :options="permissionOptions" />
      </div>

      <p v-if="error" class="member-form__error">{{ error }}</p>
    </div>

    <template #actions>
      <span class="member-form__spacer" />
      <UiButton variant="secondary" :disabled="busy" @click="emit('update:visible', false)">
        取消
      </UiButton>
      <UiButton variant="primary" :loading="busy" :disabled="!selected" @click="save">
        添加
      </UiButton>
    </template>
  </UiDialog>
</template>

<style scoped>
.member-form {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.member-form__row {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.member-form__label {
  color: var(--text-muted);
  font-size: 12px;
}

.member-form :deep(.ui-search),
.member-form :deep(.ui-select) {
  width: 100%;
}

.member-form__results {
  display: flex;
  flex-direction: column;
  gap: 2px;
  height: 196px;
  box-sizing: border-box;
  padding: 4px;
  overflow-y: auto;
  border: 1px solid var(--border);
  border-radius: 4px;
  background: var(--bg);
}

.member-form__state {
  margin: 0;
  padding: 12px 0;
  color: var(--text-subtle);
  font-size: 12px;
  text-align: center;
}

.member-form__user {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  gap: 8px;
  padding: 6px 8px;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--text);
  font-family: inherit;
  text-align: left;
  cursor: pointer;
}

.member-form__user:hover {
  background: var(--surface-hover);
}

.member-form__user.is-selected {
  background: var(--surface-active, var(--surface-hover));
  outline: 1px solid var(--accent);
}

.member-form__person {
  display: flex;
  flex: 1;
  align-items: baseline;
  gap: 6px;
  min-width: 0;
}

.member-form__name {
  overflow: hidden;
  font-size: 12.5px;
  font-weight: 500;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.member-form__login {
  flex-shrink: 0;
  color: var(--text-subtle);
  font-size: 11px;
}

.member-form__email {
  overflow: hidden;
  max-width: 140px;
  color: var(--text-muted);
  font-size: 11px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.member-form__error {
  margin: 0;
  color: var(--danger);
  font-size: 12px;
  line-height: 1.6;
}

.member-form__spacer {
  flex: 1;
}
</style>
