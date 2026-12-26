<script setup lang="ts">
// 使っているもののライセンスを出すボタン。文は scripts/collectLicenses.mjs で作ったファイル。
// 大きい（約 250 KB）ので、開いたときに初めて読む。アプリに入っているファイルで、外部には通信しない
import { ref } from 'vue'
import ModalDialog from '../shell/ModalDialog.vue'

const open = ref(false)
const text = ref<string | null>(null)
const failed = ref(false)

async function show(): Promise<void> {
  open.value = true
  if (text.value !== null) return
  failed.value = false
  try {
    text.value = (await import('./thirdPartyLicenses.txt?raw')).default
  } catch {
    failed.value = true
  }
}
</script>

<template>
  <button type="button" data-action="licenses" @click="show">ライセンス</button>
  <ModalDialog v-if="open" title="使っているもののライセンス" wide @close="open = false">
    <p v-if="failed" role="alert">ライセンスの一覧を読み込めませんでした。アプリを開き直してください。</p>
    <p v-else-if="text === null">読み込んでいます…</p>
    <pre v-else class="text" tabindex="0" data-testid="licenses-text">{{ text }}</pre>
    <template #actions>
      <button type="button" data-action="close-licenses" @click="open = false">閉じる</button>
    </template>
  </ModalDialog>
</template>

<style scoped>
.text {
  margin: 0;
  max-height: 65vh;
  overflow: auto;
  font-family: ui-monospace, monospace;
  font-size: 12px;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
</style>
