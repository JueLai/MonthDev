<script setup lang="ts">
import { computed } from 'vue'
import { RotateCcw } from 'lucide-vue-next'
import type { SettingsFieldDef } from './fields'

/**
 * 单条设置项：标题 + 说明 + 控件，已修改时左侧竖条 + 悬停出现重置。
 * 版式对齐根目录的 settings-panel-demo.html（.setting / .ctl / .check），
 * 颜色全部走项目 CSS 变量，深浅主题自动跟随。
 */

const props = defineProps<{ field: SettingsFieldDef }>()

const control = computed(() => props.field.control)
const modified = computed(() => props.field.isModified())

/** 字符串类控件的输入（原样写回，由字段自己的 set 做归一化） */
const text = computed({
  get: () => String(props.field.get() ?? ''),
  set: (next: string) => props.field.set(next),
})

/** 数字控件：输入过程中不往 store 写（否则每敲一个字就被 clamp），失焦/回车时再提交 */
function onNumberChange(event: Event): void {
  const input = event.target as HTMLInputElement
  const raw = input.value.trim()
  const next = Number(raw)
  if (raw && Number.isFinite(next)) props.field.set(next)
  // 无论提交与否都把显示值对回字段的真实值（空值/越界会被 clamp 回边界）
  input.value = String(props.field.get())
}

const checked = computed({
  get: () => Boolean(props.field.get()),
  set: (next: boolean) => props.field.set(next),
})

const selected = computed({
  get: () => String(props.field.get() ?? ''),
  set: (next: string) => props.field.set(next),
})

/** 多选（checklist）：当前勾选集合 */
const checkedList = computed(() => {
  const value = props.field.get()
  return new Set(Array.isArray(value) ? value : [value])
})

function toggleListItem(value: string, on: boolean): void {
  const next = new Set(checkedList.value)
  if (on) next.add(value)
  else next.delete(value)
  const c = props.field.control
  const order = c.type === 'checklist' ? c.options.map((option) => option.value) : []
  // 按选项顺序回写，保证存出来的数组稳定（不会因为点选顺序变来变去）
  props.field.set(order.filter((item) => next.has(item)))
}
</script>

<template>
  <div class="setting" :class="{ 'is-modified': modified }">
    <div class="setting__head">
      <span class="setting__title">{{ field.title }}</span>
      <button
        v-if="modified"
        type="button"
        class="setting__reset"
        title="重置为默认值"
        @click="field.reset()"
      >
        <RotateCcw :size="12" />
        重置
      </button>
    </div>
    <p class="setting__desc">{{ field.desc }}</p>

    <div class="setting__control">
      <!-- 开关 -->
      <label v-if="control.type === 'checkbox'" class="check">
        <input v-model="checked" type="checkbox" :aria-label="field.title" />
        <span class="check__box" />
      </label>

      <!-- 多选列表 -->
      <div v-else-if="control.type === 'checklist'" class="checklist">
        <label v-for="option in control.options" :key="option.value" class="check checklist__item">
          <input
            type="checkbox"
            :checked="checkedList.has(option.value)"
            @change="toggleListItem(option.value, ($event.target as HTMLInputElement).checked)"
          />
          <span class="check__box" />
          <span class="checklist__label">{{ option.label }}</span>
        </label>
      </div>

      <!-- 下拉 -->
      <select
        v-else-if="control.type === 'select'"
        v-model="selected"
        class="ctl ctl--select"
        :aria-label="field.title"
      >
        <option v-for="option in control.options" :key="option.value" :value="option.value">
          {{ option.label }}
        </option>
      </select>

      <!-- 数字 -->
      <span v-else-if="control.type === 'number'" class="ctl-wrap">
        <input
          class="ctl ctl--num"
          type="number"
          :value="String(field.get())"
          :min="control.min"
          :max="control.max"
          :step="control.step"
          :aria-label="field.title"
          @change="onNumberChange"
        />
        <span v-if="control.unit" class="ctl-unit">{{ control.unit }}</span>
      </span>

      <!-- 文本 / 密码 -->
      <input
        v-else-if="control.type === 'text' || control.type === 'password'"
        v-model="text"
        class="ctl ctl--text"
        :type="control.type === 'password' ? 'password' : 'text'"
        :placeholder="control.placeholder"
        :aria-label="field.title"
        spellcheck="false"
      />

      <!-- 多行文本 -->
      <textarea
        v-else-if="control.type === 'textarea'"
        v-model="text"
        class="ctl ctl--area"
        :rows="control.rows ?? 3"
        :placeholder="control.placeholder"
        :aria-label="field.title"
      />
    </div>
  </div>
</template>

<style scoped>
.setting {
  position: relative;
  padding: 12px 0 12px 16px;
}

.setting + .setting {
  border-top: 1px solid var(--border);
}

/* 已修改：左侧一条强调色竖条（对齐 demo 的 .setting.is-modified::before） */
.setting.is-modified::before {
  content: '';
  position: absolute;
  top: 12px;
  bottom: 12px;
  left: 0;
  width: 2px;
  border-radius: 1px;
  background: var(--accent);
}

.setting__head {
  display: flex;
  align-items: center;
  gap: 10px;
}

.setting__title {
  color: var(--text);
  font-size: 13px;
  font-weight: 500;
  line-height: 1.4;
}

.setting__reset {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  margin-left: auto;
  padding: 2px 6px;
  border: none;
  border-radius: 3px;
  background: transparent;
  color: var(--text-subtle);
  font-family: inherit;
  font-size: 11px;
  cursor: pointer;
  opacity: 0;
  transition:
    opacity 120ms ease,
    background-color 120ms ease,
    color 120ms ease;
}

.setting:hover .setting__reset,
.setting__reset:focus-visible {
  opacity: 1;
}

.setting__reset:hover {
  background: var(--surface-hover);
  color: var(--text);
}

.setting__desc {
  max-width: 660px;
  margin: 3px 0 9px;
  color: var(--text-subtle);
  font-size: 12px;
  line-height: 1.55;
}

/* ------------------------------------------------------------ 控件 */

.ctl {
  height: 28px;
  padding: 0 9px;
  border: 1px solid transparent;
  border-radius: 4px;
  background: var(--surface-muted);
  color: var(--text);
  font-family: inherit;
  font-size: 13px;
}

.ctl:hover {
  background: var(--surface-hover);
}

.ctl:focus {
  border-color: var(--accent);
  outline: none;
  background: var(--surface);
}

.ctl--num {
  width: 100px;
  font-variant-numeric: tabular-nums;
}

.ctl--text {
  width: 340px;
  max-width: 100%;
}

.ctl--select {
  min-width: 200px;
  cursor: pointer;
}

.ctl-wrap {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.ctl-unit {
  color: var(--text-subtle);
  font-size: 12px;
}

.ctl--area {
  display: block;
  box-sizing: border-box;
  width: 440px;
  max-width: 100%;
  min-height: 68px;
  padding: 7px 9px;
  font-family: var(--font-mono);
  font-size: 12px;
  line-height: 1.5;
  resize: vertical;
}

/* 复选框：16px 方框 + 对勾（对齐 demo 的 .check） */
.check {
  position: relative;
  display: inline-flex;
  align-items: center;
  cursor: pointer;
  user-select: none;
}

.check input {
  position: absolute;
  width: 0;
  height: 0;
  opacity: 0;
}

.check__box {
  display: grid;
  place-items: center;
  width: 16px;
  height: 16px;
  border: 1px solid var(--border-strong);
  border-radius: 3px;
  background: var(--surface-muted);
  transition:
    background-color 120ms ease,
    border-color 120ms ease;
}

.check:hover .check__box {
  border-color: var(--text-subtle);
}

.check input:checked + .check__box {
  border-color: var(--accent);
  background: var(--accent);
}

.check input:checked + .check__box::after {
  content: '';
  width: 8px;
  height: 4px;
  border-bottom: 2px solid #fff;
  border-left: 2px solid #fff;
  transform: rotate(-45deg) translateY(-1px);
}

.check input:focus-visible + .check__box {
  outline: 2px solid var(--accent);
  outline-offset: 1px;
}

/* 多选列表：逐项一个复选框，自动换行排布 */
.checklist {
  display: flex;
  flex-wrap: wrap;
  gap: 8px 16px;
}

.checklist__item {
  gap: 6px;
}

.checklist__label {
  color: var(--text);
  font-size: 13px;
  line-height: 1.4;
}

@media (prefers-reduced-motion: reduce) {
  .setting__reset,
  .check__box {
    transition: none;
  }
}
</style>
