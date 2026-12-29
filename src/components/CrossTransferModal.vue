<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import type { DriveAccount } from '@shared/types';
import { DRIVE_MAP } from '@/constants/drives';
import DirectoryPicker from '@/components/DirectoryPicker.vue';
import { X, ArrowLeftRight, CheckCircle2, ArrowRight } from 'lucide-vue-next';

export interface SubmittedCrossTransferInfo {
  jobId: string;
  status: string;
  targetDirPath: string;
  message: string;
}

const props = defineProps<{
  visible: boolean;
  sourceAccount: DriveAccount | null;
  allAccounts: DriveAccount[];
  selectedCount: number;
  loading?: boolean;
  submittedJob?: SubmittedCrossTransferInfo | null;
}>();

const emit = defineEmits<{
  (e: 'close'): void;
  (e: 'confirm', payload: { targetAccountId: string; targetDirPath: string }): void;
  (e: 'goCenter'): void;
}>();

const targetAccounts = computed(() =>
  props.allAccounts.filter((a) => a.id !== props.sourceAccount?.id)
);

const targetAccountId = ref('');
const targetDirPath = ref('/我的推广资源/跨盘搬运');

const selectedTargetAccount = computed(
  () => targetAccounts.value.find((a) => a.id === targetAccountId.value) || null
);

watch(
  () => props.visible,
  (val) => {
    if (val && targetAccounts.value.length > 0) {
      targetAccountId.value = targetAccounts.value[0].id;
    }
  }
);
</script>

<template>
  <div
    v-if="visible"
    data-testid="cross-transfer-modal"
    class="panlema-modal-backdrop fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 backdrop-blur-xs"
    @click.self="emit('close')"
  >
    <div class="panlema-modal-panel bg-white rounded-3xl max-w-lg shadow-2xl border border-[#EAE6DF]">
      <div class="panlema-modal-header px-4 sm:px-6 py-4 border-b border-[#EAE6DF] bg-[#FAF9F6]">
        <div class="flex items-center gap-2.5 min-w-0 flex-1">
          <div class="w-9 h-9 rounded-xl bg-blue-100 text-blue-700 flex items-center justify-center shrink-0">
            <ArrowLeftRight class="w-5 h-5" />
          </div>
          <div class="min-w-0 flex-1">
            <h3 class="text-base sm:text-lg font-bold text-slate-900 truncate">跨网盘一键搬运</h3>
            <p class="text-xs text-slate-500 truncate">把当前选中的 {{ selectedCount }} 项直接搬到另一个网盘备份</p>
          </div>
        </div>
        <button
          type="button"
          data-testid="close-cross-transfer-modal-btn"
          class="panlema-modal-close-btn bg-slate-100 hover:bg-slate-200 border border-slate-300/80 text-slate-700"
          aria-label="关闭跨网盘搬运弹窗"
          title="关闭"
          @click="emit('close')"
        >
          <X class="w-5 h-5 stroke-[2.4]" />
        </button>
      </div>

      <div class="panlema-modal-body p-4 sm:p-6 space-y-4">
        <div
          v-if="submittedJob"
          data-testid="cross-transfer-queued-panel"
          class="rounded-2xl bg-emerald-50 border border-emerald-200 p-4 space-y-3"
        >
          <div class="flex items-start gap-3">
            <div class="w-9 h-9 rounded-xl bg-emerald-100 text-emerald-700 flex items-center justify-center shrink-0">
              <CheckCircle2 class="w-5 h-5" />
            </div>
            <div class="min-w-0 flex-1 space-y-1">
              <h4 class="text-sm font-extrabold text-emerald-900">
                {{ submittedJob.status === 'success' ? '跨盘搬运任务已完成' : '任务已加入跨盘搬运队列' }}
              </h4>
              <p class="text-xs text-emerald-800 leading-relaxed break-words">
                {{ submittedJob.message }}
              </p>
            </div>
          </div>
          <div class="rounded-xl bg-white/80 border border-emerald-200/80 px-3.5 py-2.5 text-xs text-slate-600 space-y-1">
            <div v-if="submittedJob.jobId" class="flex items-center justify-between gap-2">
              <span class="text-slate-400">任务编号</span>
              <span class="font-mono font-bold text-slate-800 truncate">{{ submittedJob.jobId }}</span>
            </div>
            <div class="flex items-center justify-between gap-2">
              <span class="text-slate-400">目标目录</span>
              <span class="font-mono font-bold text-slate-800 truncate">{{ submittedJob.targetDirPath }}</span>
            </div>
          </div>
          <p class="text-[11px] text-emerald-700">
            大文件将在后台持续流式分片中转，你可以前往「跨网盘搬运中心」查看实时进度、分片明细或暂停恢复。
          </p>
        </div>

        <template v-else>
          <div v-if="targetAccounts.length === 0" class="rounded-2xl bg-amber-50 border border-amber-200 p-4 text-sm text-amber-900">
            你目前只有 1 个网盘账号，请先在“我的网盘”里再添加 1 个账号，就能跨网盘互相搬运啦！
          </div>

          <template v-else>
            <div>
              <label class="block text-sm font-bold text-slate-800 mb-1.5">搬运到哪个网盘？</label>
              <select
                v-model="targetAccountId"
                class="w-full px-4 py-3 rounded-xl border border-[#DFDBD2] bg-white text-sm font-medium focus:outline-none focus:ring-2 focus:ring-blue-500/30"
              >
                <option v-for="acc in targetAccounts" :key="acc.id" :value="acc.id">
                  {{ acc.name }}（{{ DRIVE_MAP[acc.driveType]?.name }} · {{ acc.mode === 'sandbox' ? '体验沙盒' : '真实网盘' }}）
                </option>
              </select>
            </div>

            <div>
              <label class="block text-sm font-bold text-slate-800 mb-1.5">存到对方的哪个文件夹？</label>
              <DirectoryPicker
                v-model="targetDirPath"
                :account="selectedTargetAccount"
                placeholder="/我的推广资源/跨盘搬运"
              />
            </div>
          </template>
        </template>
      </div>

      <div class="panlema-modal-footer px-4 sm:px-6 py-3.5 sm:py-4 border-t border-[#EAE6DF] bg-[#FAF9F6] flex flex-wrap justify-end gap-2.5">
        <template v-if="submittedJob">
          <button
            type="button"
            class="min-h-[42px] px-4 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 border border-[#DFDBD2] text-slate-700 font-semibold text-sm"
            @click="emit('close')"
          >
            留在当前页
          </button>
          <button
            type="button"
            data-testid="cross-transfer-go-center-btn"
            class="min-h-[42px] px-5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-bold text-sm shadow-md shadow-blue-600/20 inline-flex items-center gap-1.5"
            @click="emit('goCenter')"
          >
            前往跨网盘搬运中心
            <ArrowRight class="w-4 h-4" />
          </button>
        </template>
        <template v-else>
          <button
            type="button"
            class="min-h-[42px] px-4 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 border border-[#DFDBD2] text-slate-700 font-semibold text-sm"
            @click="emit('close')"
          >
            取消
          </button>
          <button
            v-if="targetAccounts.length > 0"
            type="button"
            data-testid="cross-transfer-confirm-btn"
            :disabled="loading"
            class="min-h-[42px] px-5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white font-bold text-sm shadow-md shadow-blue-600/20"
            @click="emit('confirm', { targetAccountId, targetDirPath })"
          >
            {{ loading ? '正在加入搬运队列...' : '立刻开始跨盘搬运' }}
          </button>
        </template>
      </div>
    </div>
  </div>
</template>
