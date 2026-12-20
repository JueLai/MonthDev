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
  saveCommandPolicy,
  type CommandPolicyCheck,
  type CommandPolicyResponse,
} from '../../api/settings'
import { useToastStore } from '../../stores/toast'

const toast = useToastStore()

const policy = ref<CommandPolicyResponse | null>(null)
const whitelistText = ref('')
const blacklistText = ref('')
const loading = ref(false)
const saving = ref(false)
const checkInput = ref('')
const checking = ref(false)
const checkResult = ref<CommandPolicyCheck | null>(null)

const hardBlacklist = computed(() => policy.value?.hard_blacklist ?? [])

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
    const data = await getCommandPolicy()
    policy.value = data
    whitelistText.value = data.whitelist.join('\n')
    blacklistText.value = data.blacklist.join('\n')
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
    const saved = await saveCommandPolicy({
      whitelist: toLines(whitelistText.value),
      blacklist: toLines(blacklistText.value),
    })
    policy.value = {
      ...saved,
      hard_blacklist: policy.value?.hard_blacklist ?? [],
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

async function runCheck() {
  const command = checkInput.value.trim()
  if (!command || checking.value) return
  checking.value = true
  try {
    checkResult.value = await checkCommandPolicy(command)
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
        <UiButton variant="primary" size="sm" :loading="saving" @click="submit">
          保存命令策略
        </UiButton>
      </div>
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
  justify-content: flex-end;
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
