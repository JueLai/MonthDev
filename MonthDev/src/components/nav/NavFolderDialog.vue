<script setup lang="ts">
import { computed } from 'vue'
import { Folder, FolderPlus } from 'lucide-vue-next'
import NavShortcutGrid from './NavShortcutGrid.vue'
import UiButton from '../ui/UiButton.vue'
import UiDialog from '../ui/UiDialog.vue'
import { useNavStore } from '../../stores/nav'
import type { NavFolder, NavShortcut } from '../../stores/nav'

const props = withDefaults(
  defineProps<{
    visible: boolean
    /** 当前打开的文件夹；为空时不渲染内容 */
    folder?: NavFolder | null
  }>(),
  { folder: null },
)

const emit = defineEmits<{
  (e: 'update:visible', value: boolean): void
  (e: 'add', folderId: string): void
  (e: 'edit', shortcut: NavShortcut): void
  (e: 'remove', shortcut: NavShortcut): void
}>()

const nav = useNavStore()

const items = computed(() => (props.folder ? nav.shortcutsIn(props.folder.id) : []))

function close(): void {
  emit('update:visible', false)
}

function moveOut(shortcut: NavShortcut): void {
  nav.moveShortcut(shortcut.id, '')
}

/** 文件夹内的拖拽排序 */
function reorder(draggedId: string, targetId: string, after: boolean): void {
  nav.relocate(draggedId, targetId, after)
}
</script>

<template>
  <UiDialog
    :visible="visible"
    :title="folder ? folder.name : '文件夹'"
    :icon="Folder"
    :width="520"
    @update:visible="emit('update:visible', $event)"
  >
    <div class="nav-folder">
      <NavShortcutGrid
        v-if="items.length"
        :shortcuts="items"
        :show-add="false"
        show-move-out
        @edit="emit('edit', $event)"
        @remove="emit('remove', $event)"
        @move-out="moveOut"
        @reorder="reorder"
      />
      <div v-else class="nav-folder__empty">
        这个文件夹还是空的，点下面的按钮把快捷方式放进来
      </div>
      <p v-if="items.length" class="nav-folder__hint">
        悬停卡片可编辑、删除或移出文件夹；拖拽卡片可以调整顺序
      </p>
    </div>

    <template #actions>
      <UiButton variant="ghost" @click="close">关闭</UiButton>
      <UiButton variant="primary" @click="folder && emit('add', folder.id)">
        <FolderPlus :size="14" />
        添加到文件夹
      </UiButton>
    </template>
  </UiDialog>
</template>

<style scoped>
.nav-folder {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.nav-folder__empty {
  padding: 22px;
  border: 1px dashed var(--border);
  border-radius: 11px;
  background: var(--surface-muted);
  color: var(--text-subtle);
  font-size: 13px;
  text-align: center;
}

.nav-folder__hint {
  margin: 0;
  color: var(--text-subtle);
  font-size: 12px;
}
</style>
