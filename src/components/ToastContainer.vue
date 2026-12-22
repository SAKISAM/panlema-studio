<script setup lang="ts">
import { CheckCircle2, AlertTriangle, AlertCircle, Info } from 'lucide-vue-next';
import { useToast } from '@/composables/useToast';

const { toasts } = useToast();
</script>

<template>
  <div class="fixed bottom-[calc(5.25rem+env(safe-area-inset-bottom))] lg:bottom-6 right-3 sm:right-4 lg:right-6 z-[90] flex flex-col gap-2.5 max-w-sm w-[calc(100vw-1.5rem)] sm:w-[calc(100vw-2rem)] pointer-events-none">
    <TransitionGroup name="toast">
      <div
        v-for="item in toasts"
        :key="item.id"
        class="pointer-events-auto flex items-start gap-3 px-4 py-3.5 rounded-2xl shadow-lg border backdrop-blur-md text-sm font-medium"
        :class="{
          'bg-emerald-50/95 border-emerald-200 text-emerald-900': item.type === 'success',
          'bg-amber-50/95 border-amber-300 text-amber-950': item.type === 'warning',
          'bg-rose-50/95 border-rose-200 text-rose-900': item.type === 'error',
          'bg-blue-50/95 border-blue-200 text-blue-900': item.type === 'info',
        }"
      >
        <CheckCircle2 v-if="item.type === 'success'" class="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
        <AlertTriangle v-else-if="item.type === 'warning'" class="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
        <AlertCircle v-else-if="item.type === 'error'" class="w-5 h-5 text-rose-600 shrink-0 mt-0.5" />
        <Info v-else class="w-5 h-5 text-blue-600 shrink-0 mt-0.5" />
        <span class="leading-relaxed">{{ item.message }}</span>
      </div>
    </TransitionGroup>
  </div>
</template>

<style scoped>
.toast-enter-active,
.toast-leave-active {
  transition: all 0.25s ease;
}
.toast-enter-from,
.toast-leave-to {
  opacity: 0;
  transform: translateY(-10px) scale(0.96);
}
</style>
