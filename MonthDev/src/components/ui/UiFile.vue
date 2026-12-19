<script setup lang="ts">
import { ref } from 'vue'
import { Paperclip, X } from 'lucide-vue-next'

const props = withDefaults(
  defineProps<{
    multiple?: boolean
    accept?: string
    disabled?: boolean
  }>(),
  {
    multiple: false,
    disabled: false,
  },
)

const model = defineModel<File[]>({ default: () => [] })

const input = ref<HTMLInputElement | null>(null)

function pick() {
  if (!props.disabled) input.value?.click()
}

function handleChange(event: Event) {
  const target = event.target as HTMLInputElement
  const files = Array.from(target.files ?? [])
  model.value = props.multiple ? [...model.value, ...files] : files.slice(0, 1)
  target.value = ''
}

function remove(index: number) {
  const next = [...model.value]
  next.splice(index, 1)
  model.value = next
}

function formatSize(size: number) {
  if (size < 1024) return `${size} B`
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`
  return `${(size / 1024 / 1024).toFixed(1)} MB`
}
</script>

<template>
  <div class="ui-file">
    <input
      ref="input"
      class="ui-file__native"
      type="file"
      :multiple="multiple"
      :accept="accept"
      tabindex="-1"
      @change="handleChange"
    />

    <button
      type="button"
      class="ui-file__trigger"
      :disabled="disabled"
      @click="pick"
    >
      <Paperclip :size="14" />
      选择文件
    </button>

    <ul v-if="model.length" class="ui-file__list">
      <li v-for="(file, index) in model" :key="`${file.name}-${index}`" class="ui-file__item">
        <span class="ui-file__name">{{ file.name }}</span>
        <span class="ui-file__size">{{ formatSize(file.size) }}</span>
        <button
          type="button"
          class="ui-file__remove"
          aria-label="移除"
          :disabled="disabled"
          @click="remove(index)"
        >
          <X :size="12" />
        </button>
      </li>
    </ul>
  </div>
</template>

<style scoped>
.ui-file {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

.ui-file__native {
  display: none;
}

.ui-file__trigger {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 30px;
  padding: 0 10px;
  border: 1px dashed var(--border-strong);
  border-radius: 4px;
  background: var(--surface);
  color: var(--text);
  font-family: inherit;
  font-size: 13px;
  font-weight: 500;
  cursor: pointer;
  transition:
    background-color 150ms ease,
    border-color 150ms ease;
}

.ui-file__trigger:hover:not(:disabled) {
  background: var(--surface-hover);
  border-color: var(--border-strong);
}

.ui-file__trigger:active:not(:disabled) {
  background: var(--surface-active);
}

.ui-file__trigger:disabled {
  color: var(--text-disabled);
  cursor: default;
}

.ui-file__trigger:focus-visible {
  outline: 1px solid var(--accent);
  outline-offset: -1px;
}

.ui-file__list {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.ui-file__item {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 26px;
  padding: 0 4px 0 8px;
  border-radius: 4px;
  background: var(--surface-hover);
  font-size: 12px;
}

.ui-file__name {
  max-width: 180px;
  overflow: hidden;
  color: var(--text);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ui-file__size {
  color: var(--text-muted);
}

.ui-file__remove {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 18px;
  height: 18px;
  padding: 0;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--text-muted);
  cursor: pointer;
}

.ui-file__remove:hover:not(:disabled) {
  background: var(--surface-active);
  color: var(--text);
}

@media (prefers-reduced-motion: reduce) {
  .ui-file__trigger {
    transition: none;
  }
}
</style>
