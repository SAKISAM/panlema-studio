<script setup lang="ts">
import { ref, watch } from 'vue';
import type { ResourceLibrary } from '@shared/types';
import { api } from '@/api/client';
import { isVipRequiredError } from '@/api/vipError';
import { useToast } from '@/composables/useToast';
import { useLicense } from '@/composables/useLicense';
import { X, Film, Sparkles, Star, Loader2, CheckCircle2 } from 'lucide-vue-next';

const props = defineProps<{
  visible: boolean;
  libraries?: ResourceLibrary[];
  defaultLibraryId?: string;
}>();

const emit = defineEmits<{
  (e: 'close'): void;
  (e: 'scraped'): void;
}>();

const toast = useToast();
const { requireVipAction } = useLicense();
const titlesText = ref('沙丘2 4K蓝光原盘\n星际穿越 IMAX重制版\n三体 4K杜比视界 S01E01\nBBC 地球脉动 纪录片');
const targetLibraryId = ref('');
const scraping = ref(false);
const mode = ref<'tmdb' | 'builtin'>('builtin');
const results = ref<Array<{
  rawTitle: string;
  cleanTitle: string;
  year: string;
  rating: string;
  seasonEpisode: string;
  posterUrl: string;
  overview: string;
  tags: string[];
  source: 'tmdb' | 'builtin';
}>>([]);

watch(
  () => props.visible,
  (val) => {
    if (val) {
      targetLibraryId.value = props.defaultLibraryId || props.libraries?.[0]?.id || '';
      results.value = [];
    }
  }
);

async function runScrape() {
  if (!requireVipAction('AI 智能整理与影视刮削')) return;
  const titles = titlesText.value
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (titles.length === 0) {
    toast.error('请每行输入一个待刮削的电影或剧集名称');
    return;
  }
  scraping.value = true;
  try {
    const res = await api.batchScrape(titles, targetLibraryId.value);
    results.value = res.results;
    mode.value = res.mode;
    toast.success(res.message);
    emit('scraped');
  } catch (err: any) {
    if (!isVipRequiredError(err)) {
      toast.error(err.message);
    }
  } finally {
    scraping.value = false;
  }
}
</script>

<template>
  <div
    v-if="visible"
    data-testid="batch-scrape-modal"
    class="panlema-modal-backdrop fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs"
    @click.self="emit('close')"
  >
    <div class="panlema-modal-panel bg-white rounded-3xl max-w-3xl shadow-2xl border border-[#EAE6DF]">
      <div class="panlema-modal-header px-4 sm:px-6 py-4 bg-gradient-to-r from-indigo-600 to-purple-600 text-white">
        <div class="flex items-center gap-2.5 min-w-0 flex-1">
          <Film class="w-5 h-5 text-amber-300 shrink-0" />
          <div class="min-w-0 flex-1">
            <h3 class="font-extrabold text-sm sm:text-base truncate">批量影视刮削（TMDB / 内置元数据库）</h3>
            <p class="text-[11px] sm:text-xs text-indigo-100 truncate">自动识别影视名、年份、季集、评分与封面海报，一键写入资源库</p>
          </div>
        </div>
        <button
          type="button"
          data-testid="close-batch-scrape-modal-btn"
          class="panlema-modal-close-btn bg-white/20 hover:bg-white/30 border border-white/30 text-white"
          aria-label="关闭批量刮削弹窗"
          title="关闭"
          @click="emit('close')"
        >
          <X class="w-5 h-5 stroke-[2.4]" />
        </button>
      </div>

      <div class="panlema-modal-body p-4 sm:p-6 space-y-4">
        <div class="space-y-2">
          <label class="block text-xs font-bold text-slate-700">待刮削的影片 / 剧集列表（每行一条）</label>
          <textarea
            v-model="titlesText"
            rows="4"
            class="w-full rounded-2xl border border-[#DFDBD2] bg-[#FAF9F6] focus:bg-white p-3.5 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500/30"
          />
        </div>

        <div class="flex flex-col sm:flex-row gap-3 items-stretch sm:items-end">
          <div v-if="libraries && libraries.length > 0" class="flex-1">
            <label class="block text-xs font-bold text-slate-700 mb-1">刮削后自动写入资源库（可选）</label>
            <select
              v-model="targetLibraryId"
              class="w-full px-3.5 py-2.5 rounded-xl border border-[#DFDBD2] bg-white text-sm font-medium"
            >
              <option value="">仅预览刮削结果，暂不写入资源库</option>
              <option v-for="lib in libraries" :key="lib.id" :value="lib.id">
                写入「{{ lib.name }}」({{ lib.category }})
              </option>
            </select>
          </div>

          <button
            type="button"
            data-testid="run-batch-scrape-btn"
            :disabled="scraping"
            class="px-6 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white font-bold text-sm inline-flex items-center justify-center gap-2 shadow-md shadow-indigo-600/20"
            @click="runScrape"
          >
            <Loader2 v-if="scraping" class="w-4 h-4 animate-spin" />
            <Sparkles v-else class="w-4 h-4 text-amber-300" />
            {{ scraping ? '正在批量刮削海报与评分...' : '开始批量影视刮削' }}
          </button>
        </div>

        <div v-if="results.length > 0" class="space-y-3 pt-2 border-t border-[#EAE6DF]">
          <div class="flex items-center justify-between text-xs">
            <span class="font-bold text-emerald-700 inline-flex items-center gap-1">
              <CheckCircle2 class="w-4 h-4" />
              刮削完成：共匹配 {{ results.length }} 部（数据源：{{ mode === 'tmdb' ? 'TMDB API' : '内置高精影视库' }}）
            </span>
          </div>

          <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div
              v-for="r in results"
              :key="r.rawTitle"
              class="rounded-2xl border border-[#EAE6DF] bg-[#FAF9F6] p-3 flex gap-3"
            >
              <div
                class="w-16 h-22 rounded-xl shrink-0 flex flex-col items-center justify-center text-white p-1.5 text-center shadow-sm"
                :style="r.posterUrl.startsWith('http') ? { backgroundImage: `url(${r.posterUrl})`, backgroundSize: 'cover' } : { background: r.posterUrl }"
              >
                <span class="text-[10px] font-extrabold bg-black/35 px-1.5 py-0.5 rounded">{{ r.year }}</span>
                <span class="text-[11px] font-bold mt-1 line-clamp-2 leading-tight">{{ r.cleanTitle.slice(0, 8) }}</span>
              </div>
              <div class="min-w-0 flex-1 space-y-1">
                <div class="flex items-center justify-between gap-1">
                  <div class="font-extrabold text-sm text-slate-900 truncate">{{ r.cleanTitle }}</div>
                  <span class="inline-flex items-center gap-0.5 text-xs font-extrabold text-amber-600 shrink-0">
                    <Star class="w-3.5 h-3.5 fill-amber-400 text-amber-500" />
                    {{ r.rating }}
                  </span>
                </div>
                <div class="text-[11px] font-bold text-indigo-700">{{ r.seasonEpisode }}</div>
                <p class="text-xs text-slate-500 line-clamp-2 leading-relaxed">{{ r.overview }}</p>
              </div>
            </div>
          </div>
        </div>
      </div>

      <div class="panlema-modal-footer px-4 sm:px-6 py-3 border-t border-[#EAE6DF] bg-[#FAF9F6] flex justify-end">
        <button
          type="button"
          class="min-h-[40px] px-5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 border border-[#DFDBD2] text-slate-700 font-bold text-xs sm:text-sm"
          @click="emit('close')"
        >
          关闭
        </button>
      </div>
    </div>
  </div>
</template>
