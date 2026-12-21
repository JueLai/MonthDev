<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { Search, ShieldAlert } from 'lucide-vue-next'
import UiButton from '../ui/UiButton.vue'
import UiInput from '../ui/UiInput.vue'
import UiTextarea from '../ui/UiTextarea.vue'
import { getErrorMessage } from '../../api/client'
import {
  checkCommandPolicy,
  getCommandPolicy,
  getProjectCommandPolicy,
  resetProjectCommandPolicy,
  saveCommandPolicy,
  saveProjectCommandPolicy,
  type CommandPolicyCheck,
  type CommandPolicyResponse,
} from '../../api/settings'
import { useToastStore } from '../../stores/toast'

const props = withDefaults(defineProps<{ projectId?: string }>(), { projectId: '' })

/** 有 projectId = 项目作用域：读写 .monthdev/agent.json 的 command_policy 段 */
const isProject = computed(() => Boolean(props.projectId))

const toast = useToastStore()

const policy = ref<CommandPolicyResponse | null>(null)
const whitelistText = ref('')
const blacklistText = ref('')
const inheritGlobal = ref(true)
const loading = ref(false)
const saving = ref(false)
const resetting = ref(false)
const checkInput = ref('')
const checking = ref(false)
const checkResult = ref<CommandPolicyCheck | null>(null)

const hardBlacklist = computed(() => policy.value?.hard_blacklist ?? [])
/** 项目未配置时（is_custom=false）没有可清除的覆盖 */
const hasOverride = computed(() => Boolean(policy.value?.project?.is_custom))
const globalPolicy = computed(() => policy.value?.global ?? { whitelist: [], blacklist: [] })

function toLines(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
}

const checkLabel = computed(() => {
  const result = checkResult.value
  if (!result) return ''
  if (result.decision === 'deny') return '禁止执行'
  if (result.decision === 'allow') return '命中白名单，跳过审批'
  return '未命中策略，按原有审批流程处理'
})

const checkTone = computed(() => {
  const decision = checkResult.value?.decision
  if (decision === 'deny') return 'is-deny'
  if (decision === 'allow') return 'is-allow'
  return 'is-default'
})

async function loadPolicy() {
  loading.value = true
  try {
    const data = isProject.value
      ? await getProjectCommandPolicy(props.projectId)
      : await getCommandPolicy()
    policy.value = data
    // 项目作用域下编辑的是项目层清单，不是合并后的生效值
    const own = isProject.value
      ? { whitelist: data.project?.whitelist ?? [], blacklist: data.project?.blacklist ?? [] }
      : data
    whitelistText.value = own.whitelist.join('\n')
    blacklistText.value = own.blacklist.join('\n')
    inheritGlobal.value = data.inherit_blacklist !== false
  } catch (err) {
    toast.error(getErrorMessage(err))
  } finally {
    loading.value = false
  }
}

async function submit() {
  if (saving.value) return
  saving.value = true
  try {
    if (isProject.value) {
      const data = await saveProjectCommandPolicy(props.projectId, {
        whitelist: toLines(whitelistText.value),
        blacklist: toLines(blacklistText.value),
        inherit_blacklist: inheritGlobal.value,
      })
      policy.value = data
      whitelistText.value = (data.project?.whitelist ?? []).join('\n')
      blacklistText.value = (data.project?.blacklist ?? []).join('\n')
      toast.success('项目命令策略已保存（仅当前项目生效）')
      return
    }
    const saved = await saveCommandPolicy({
      whitelist: toLines(whitelistText.value),
      blacklist: toLines(blacklistText.value),
    })
    policy.value = {
      ...(policy.value ?? { hard_blacklist: [] }),
      ...saved,
    }
    whitelistText.value = saved.whitelist.join('\n')
    blacklistText.value = saved.blacklist.join('\n')
    toast.success('命令策略已保存')
  } catch (err) {
    toast.error(getErrorMessage(err))
  } finally {
    saving.value = false
  }
}

/** 清除项目层策略，回到继承全局 */
async function resetPolicy() {
  if (resetting.value || !isProject.value) return
  resetting.value = true
  try {
    const data = await resetProjectCommandPolicy(props.projectId)
    policy.value = data
    whitelistText.value = ''
    blacklistText.value = ''
    inheritGlobal.value = true
    toast.success('已恢复为继承全局命令策略')
  } catch (err) {
    toast.error(getErrorMessage(err))
  } finally {
    resetting.value = false
  }
}

async function runCheck() {
  const command = checkInput.value.trim()
  if (!command || checking.value) return
  checking.value = true
  try {
    checkResult.value = await checkCommandPolicy(command, isProject.value ? props.projectId : '')
  } catch (err) {
    toast.error(getErrorMessage(err))
  } finally {
    checking.value = false
  }
}

onMounted(() => {
  void loadPolicy()
})
</script>

<template>
  <div class="policy">
    <p class="policy__hint">
      每行一条命令模式，按 Shell 分段（; &amp;&amp; || | 换行 $() 等）后逐段匹配，<code>*</code>
      为通配符。黑名单与内置硬黑名单优先于白名单；白名单命中后跳过审批，黑名单命中后直接拒绝。此策略用于降低误操作风险，不能替代沙箱。
    </p>
    <p v-if="isProject" class="policy__hint">
      这里是当前项目的策略（写入 <code>.monthdev/agent.json</code>），只能收紧不能放宽：内置硬黑名单始终生效。
    </p>

    <div v-if="loading" class="policy__state">加载命令策略…</div>
    <template v-else>
      <div class="policy__grid">
        <label class="field">
          <span class="field__label">命令白名单（命中后跳过审批）</span>
          <UiTextarea
            v-model="whitelistText"
            :rows="6"
            placeholder="每行一条，例如：&#10;npm run *&#10;git status"
          />
        </label>
        <label class="field">
          <span class="field__label">命令黑名单（命中后直接拒绝）</span>
          <UiTextarea
            v-model="blacklistText"
            :rows="6"
            placeholder="每行一条，例如：&#10;git push --force&#10;rm -rf *"
          />
        </label>
      </div>

      <div class="policy__actions">
        <UiButton
          v-if="isProject && hasOverride"
          variant="secondary"
          size="sm"
          :loading="resetting"
          :disabled="saving"
          @click="resetPolicy"
        >
          恢复为继承
        </UiButton>
        <UiButton variant="primary" size="sm" :loading="saving" @click="submit">
          保存命令策略
        </UiButton>
      </div>

      <template v-if="isProject">
        <label class="policy__inherit">
          <input v-model="inheritGlobal" type="checkbox" />
          <span>叠加全局默认层（关闭后本项目只看上面两份清单）</span>
        </label>
        <p class="policy__hint">
          全局默认层：白名单
          <code>{{ globalPolicy.whitelist.join('、') || '（空）' }}</code
          >；黑名单 <code>{{ globalPolicy.blacklist.join('、') || '（空）' }}</code>
        </p>
      </template>
    </template>

    <div class="policy__check">
      <span class="policy__section-title">
        <Search :size="13" />
        命令校验
      </span>
      <div class="policy__check-row">
        <UiInput
          v-model="checkInput"
          placeholder="输入一条命令测试会如何命中策略，例如：rm -rf /"
          @keydown.enter="runCheck"
        />
        <UiButton variant="secondary" size="sm" :loading="checking" @click="runCheck">
          校验
        </UiButton>
      </div>
      <div v-if="checkResult" class="policy__result" :class="checkTone">
        <span class="policy__result-label">{{ checkLabel }}</span>
        <span v-if="checkResult.reason" class="policy__result-reason">{{ checkResult.reason }}</span>
      </div>
    </div>

    <div class="policy__hard">
      <span class="policy__section-title">
        <ShieldAlert :size="13" />
        内置硬黑名单（不可覆盖）
      </span>
      <div class="policy__chips">
        <code v-for="pattern in hardBlacklist" :key="pattern" class="policy__chip">
          {{ pattern }}
        </code>
      </div>
    </div>
  </div>
</template>

<style scoped>
.policy {
  display: flex;
  flex-direction: column;
  gap: 12px;
  color: var(--text);
}

.policy__hint {
  margin: 0;
  color: var(--text-subtle);
  font-size: 12px;
  line-height: 1.6;
}

.policy__hint code {
  padding: 1px 4px;
  border-radius: 3px;
  background: var(--code-bg);
  color: var(--text-muted);
  font-family: var(--font-mono);
  font-size: 11px;
}

.policy__state {
  padding: 24px 12px;
  border: 1px dashed var(--border);
  border-radius: 6px;
  color: var(--text-subtle);
  font-size: 13px;
  text-align: center;
}

.policy__grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(240px, 1fr));
  gap: 10px;
}

.policy__actions {
  display: flex;
  gap: 8px;
  justify-content: flex-end;
}

.policy__inherit {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: var(--text-muted);
  font-size: 12px;
  cursor: pointer;
}

.policy__check,
.policy__hard {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding-top: 10px;
  border-top: 1px solid var(--border);
}

.policy__section-title {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: var(--text-muted);
  font-size: 12px;
}

.policy__check-row {
  display: flex;
  align-items: center;
  gap: 8px;
}

.policy__result {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  padding: 6px 10px;
  border: 1px solid var(--border);
  border-radius: 4px;
  background: var(--surface-muted);
  font-size: 12px;
}

.policy__result.is-deny {
  border-color: var(--danger-line);
  background: var(--danger-soft);
  color: var(--danger);
}

.policy__result.is-allow {
  border-color: var(--success-line);
  background: var(--success-soft);
  color: var(--success);
}

.policy__result.is-default {
  color: var(--text-muted);
}

.policy__result-label {
  font-weight: 500;
}

.policy__result-reason {
  opacity: 0.85;
}

.policy__chips {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}

.policy__chip {
  padding: 2px 6px;
  border: 1px solid var(--border);
  border-radius: 4px;
  background: var(--code-bg);
  color: var(--text-muted);
  font-family: var(--font-mono);
  font-size: 11px;
}

.field {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}

.field__label {
  color: var(--text-muted);
  font-size: 12px;
}
</style>
