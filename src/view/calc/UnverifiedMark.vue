<script setup lang="ts">
// ゲームの値とまだ比べていない数値の印（docs/ui.md「右パネル」）。計算の値を出す欄が共通で使う。
</script>

<template>
  <span class="unverified" title="Mod のコードから計算した数値です。ゲームで測った値とは、まだ比べていません">ゲームで未確認</span>
</template>

<style scoped>
.unverified {
  margin-left: 4px;
  font-size: 10px;
  padding: 0 4px;
  border: 1px dashed currentcolor;
  border-radius: 3px;
  opacity: 0.7;
  white-space: nowrap;
}
</style>
