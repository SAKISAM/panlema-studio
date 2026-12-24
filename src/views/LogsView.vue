<script setup lang="ts">
import { onMounted, ref } from 'vue';
import type { SystemLogRecord } from '@shared/types';
import { api } from '@/api/client';
import { formatTimeAgo } from '@/constants/drives';
import { useToast } from '@/composables/useToast';
import PageGuideBanner from '@/components/PageGuideBanner.vue';
import { ScrollText, Search, Trash2, RefreshCw } from 'lucide-vue-next';

const toast = useToast();
const logs = ref<SystemLogRecord[]>([]);
const level = ref('all');
const moduleName = ref('all');
const q = ref('');

async function loadLogs() {
  try {
    const res = await api.getLogs(level.value, moduleName.value, q.value);
    logs.value = res.logs;
  } catch (err: any) {
    toast.error(err.message);
  }
}

async function handleClear() {
  const res = await api.clearLogs();
  toast.info(res.message);
  await loadLogs();
}

function badgeClass(lv: string) {
  if (lv === 'error') return 'bg-rose-100 text-rose-700';
  if (lv === 'warn') return 'bg-amber-100 text-amber-800';
  if (lv === 'success') return 'bg-emerald-100 text-emerald-800';
  return 'bg-blue-100 text-blue-800';
}

onMounted(() => {
  void loadLogs();
});
</script>

<template>
  <div class="space-y-6 max-w-6xl mx-auto" data-testid="logs-view">
    <PageGuideBanner
      page-key="logs"
      purpose="查看各模块的运行记录，用于排查问题。"
      :steps="['按级别或模块筛选', '用关键词定位任务或文件', '刷新查看最新记录']"
    >
      <button type="button" class="px-3.5 py-2 rounded-xl bg-white border border-[#DFDBD2] text-xs font-bold inline-flex items-center gap-1" @click="loadLogs">
        <RefreshCw class="w-3.5 h-3.5" /> 刷新
      </button>
      <button type="button" class="px-3.5 py-2 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-bold inline-flex items-center gap-1" @click="handleClear">
        <Trash2 class="w-3.5 h-3.5" /> 清空日志
      </button>
    </PageGuideBanner>

    <section class="studio-card p-4 flex flex-wrap gap-2.5 items-center">
      <div class="relative flex-1 min-w-48">
        <Search class="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
        <input v-model="q" type="text" placeholder="关键词" class="w-full pl-9 pr-3 py-2 rounded-xl border border-[#DFDBD2] bg-[#FAF9F6] text-xs" @keyup.enter="loadLogs" />
      </div>
      <select v-model="level" class="px-3 py-2 rounded-xl border border-[#DFDBD2] bg-white text-xs font-bold" @change="loadLogs">
        <option value="all">全部级别</option>
        <option value="success">SUCCESS</option>
        <option value="info">INFO</option>
        <option value="warn">WARN</option>
        <option value="error">ERROR</option>
      </select>
      <select v-model="moduleName" class="px-3 py-2 rounded-xl border border-[#DFDBD2] bg-white text-xs font-bold" @change="loadLogs">
        <option value="all">全部模块</option>
        <option value="transfer">转存</option>
        <option value="text_convert">文本转链</option>
        <option value="cross_transfer">跨盘搬运</option>
        <option value="ad_remove">广告清理</option>
        <option value="ad_add">广告植入</option>
        <option value="batch_rename">批量重命名</option>
        <option value="monitor">数据监控</option>
        <option value="sync">自动同步</option>
        <option value="smart_follow">智能追更</option>
        <option value="smart_organize">AI整理</option>
        <option value="api_keys">开放接口</option>
        <option value="system">系统</option>
      </select>
      <button type="button" class="px-4 py-2 rounded-xl bg-blue-600 text-white text-xs font-bold" @click="loadLogs">检索</button>
    </section>

    <section class="studio-card overflow-hidden">
      <div class="px-5 py-3.5 border-b border-[#EAE6DF] bg-[#FAF9F6] text-xs font-extrabold text-slate-700 flex items-center gap-2">
        <ScrollText class="w-4 h-4 text-blue-600" />
        {{ logs.length }} 条
      </div>
      <div class="divide-y divide-[#F0ECE4] font-mono text-xs">
        <div v-for="log in logs" :key="log.id" class="px-5 py-3 hover:bg-[#FAF9F6] space-y-1">
          <div class="flex items-center justify-between gap-2 flex-wrap">
            <div class="flex items-center gap-2 flex-wrap">
              <span class="px-2 py-0.5 rounded uppercase font-extrabold text-[10px]" :class="badgeClass(log.level)">{{ log.level }}</span>
              <span class="px-2 py-0.5 rounded bg-slate-100 text-slate-700 font-bold text-[10px]">{{ log.module }}</span>
              <span class="font-sans font-bold text-slate-900 text-xs">{{ log.message }}</span>
            </div>
            <span class="text-[11px] text-slate-400 font-sans">{{ formatTimeAgo(log.createdAt) }}</span>
          </div>
          <div v-if="log.detail" class="text-[11px] text-slate-500 font-sans pl-1">{{ log.detail }}</div>
        </div>
      </div>
    </section>
  </div>
</template>
