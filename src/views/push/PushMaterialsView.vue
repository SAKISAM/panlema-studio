<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import type { PushDraftPayload, PushMaterial, PushMergeGroup } from '@shared/types';
import { pushApi } from '@/api/pushClient';
import { isVipRequiredError } from '@/api/vipError';
import { DRIVE_MAP } from '@/constants/drives';
import { useToast } from '@/composables/useToast';
import { useLicense } from '@/composables/useLicense';
import PageGuideBanner from '@/components/PageGuideBanner.vue';
import {
  Combine,
  RefreshCw,
  Send,
  Trash2,
  CheckCircle2,
  Eye,
  Download,
  Sparkles,
  Smartphone,
  MessageSquare,
} from 'lucide-vue-next';

const emit = defineEmits<{
  (e: 'sendToPush', draft: PushDraftPayload): void;
  (e: 'sendToMobileExpress', draft: PushDraftPayload): void;
  (e: 'sendToQqGroups', draft: PushDraftPayload): void;
}>();

const toast = useToast();
const { requireVipAction } = useLicense();

const materials = ref<PushMaterial[]>([]);
const mergeGroups = ref<PushMergeGroup[]>([]);
const selectedMatIds = ref<string[]>([]);
const titleTemplate = ref('🔥【{category}精选合集】{firstTitle}等 {count} 部纯净资源一次打包带走');
const mergeCategory = ref('4K电影');
const syncing = ref(false);
const merging = ref(false);

const selectedMaterials = computed(() =>
  materials.value.filter((m) => selectedMatIds.value.includes(m.id))
);

const previewMergedTitle = computed(() => {
  if (selectedMaterials.value.length === 0) return '请先在左侧勾选至少 2 条已验证素材';
  return titleTemplate.value
    .replace(/\{category\}/g, mergeCategory.value || selectedMaterials.value[0].category)
    .replace(/\{firstTitle\}/g, selectedMaterials.value[0].title)
    .replace(/\{count\}/g, String(selectedMaterials.value.length));
});

async function loadData() {
  try {
    const [mRes, gRes, sRes] = await Promise.all([
      pushApi.getMaterials(),
      pushApi.getMergeGroups(),
      pushApi.getSettings(),
    ]);
    materials.value = mRes.materials;
    mergeGroups.value = gRes.groups;
    if (sRes.settings.mergeTitleTemplate) {
      titleTemplate.value = sRes.settings.mergeTitleTemplate;
    }
  } catch (err: any) {
    toast.error(err.message);
  }
}

async function handleSyncVerified() {
  syncing.value = true;
  try {
    const res = await pushApi.syncVerifiedMaterials();
    materials.value = res.materials;
    toast.success(res.message);
  } catch (err: any) {
    toast.error(err.message);
  } finally {
    syncing.value = false;
  }
}

function toggleMat(id: string) {
  if (selectedMatIds.value.includes(id)) {
    selectedMatIds.value = selectedMatIds.value.filter((x) => x !== id);
  } else {
    selectedMatIds.value = [...selectedMatIds.value, id];
  }
}

async function handleCreateMergeGroup() {
  if (!requireVipAction('素材合集归并')) return;
  if (selectedMatIds.value.length < 2) {
    toast.error('请至少勾选 2 条已验证素材再生成合集归并帖');
    return;
  }
  merging.value = true;
  try {
    const res = await pushApi.createMergeGroup({
      materialIds: selectedMatIds.value,
      category: mergeCategory.value,
      titleTemplate: titleTemplate.value,
    });
    mergeGroups.value = [res.group, ...mergeGroups.value];
    selectedMatIds.value = [];
    toast.success(res.message);
    await loadData();
  } catch (err: any) {
    if (!isVipRequiredError(err)) {
      toast.error(err.message);
    }
  } finally {
    merging.value = false;
  }
}

async function handlePushGroupToTarget(group: PushMergeGroup, target: 'desktop' | 'mobile' | 'qq') {
  if (!requireVipAction('素材合集归并')) return;
  try {
    const res = await pushApi.pushMergeGroupToQueue(group.id);
    const draft: PushDraftPayload = {
      title: res.draft.title,
      content: res.draft.content,
      sourceType: 'merge_group',
      sourceId: group.id,
    };
    if (target === 'desktop') {
      toast.success('合集帖已送往「电脑插件一键发帖」');
      emit('sendToPush', draft);
    } else if (target === 'mobile') {
      toast.success('合集已送到「手机发帖」');
      emit('sendToMobileExpress', draft);
    } else {
      toast.success('合集已送到「QQ 群发」');
      emit('sendToQqGroups', draft);
    }
  } catch (err: any) {
    if (!isVipRequiredError(err)) {
      toast.error(err.message);
    }
  }
}

async function handleDeleteGroup(id: string) {
  await pushApi.deleteMergeGroup(id);
  mergeGroups.value = mergeGroups.value.filter((g) => g.id !== id);
  toast.success('已删除该合集归并组');
}

onMounted(() => {
  void loadData();
});
</script>

<template>
  <div class="space-y-6 max-w-6xl mx-auto" data-testid="push-materials-view">
    <PageGuideBanner
      page-key="push_materials"
      purpose="把多条有效分享合并成一篇合集帖。"
      :steps="['同步已测活的分享', '勾选同主题素材，合并成合集', '选择发帖渠道']"
    >
      <button
        type="button"
        data-testid="sync-verified-materials-btn"
        :disabled="syncing"
        class="px-4 py-2.5 rounded-2xl bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold text-xs sm:text-sm inline-flex items-center gap-1.5 shadow-md shrink-0"
        @click="handleSyncVerified"
      >
        <RefreshCw class="w-4 h-4" :class="syncing ? 'animate-spin' : ''" />
        同步有效分享
      </button>
    </PageGuideBanner>

    <div class="grid grid-cols-1 lg:grid-cols-12 gap-5">
      <!-- Left: Verified Materials Selector -->
      <section class="lg:col-span-6 studio-card p-5 space-y-4">
        <div class="flex items-center justify-between">
          <h2 class="font-extrabold text-base text-slate-900">素材（{{ materials.length }}）</h2>
          <span class="text-xs font-bold text-blue-600">已选 {{ selectedMatIds.length }}</span>
        </div>

        <div class="space-y-2.5 max-h-[480px] overflow-y-auto pr-1" data-testid="push-materials-list">
          <label
            v-for="m in materials"
            :key="m.id"
            class="block rounded-2xl border p-3.5 cursor-pointer transition space-y-1.5"
            :class="selectedMatIds.includes(m.id) ? 'border-blue-500 bg-blue-50/45' : 'border-[#EAE6DF] bg-[#FAF9F6]'"
          >
            <div class="flex items-start gap-2.5">
              <input type="checkbox" :checked="selectedMatIds.includes(m.id)" class="mt-1 rounded text-blue-600" @change="toggleMat(m.id)" />
              <div class="min-w-0 flex-1 space-y-1">
                <div class="flex items-center gap-1.5 flex-wrap">
                  <span class="inline-flex items-center gap-0.5 px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[10px] font-extrabold">
                    <CheckCircle2 class="w-3 h-3" /> 有效
                  </span>
                  <span class="px-2 py-0.5 rounded-md border text-[10px] font-bold" :class="[DRIVE_MAP[m.driveType]?.badgeBg, DRIVE_MAP[m.driveType]?.badgeText]">
                    {{ DRIVE_MAP[m.driveType]?.shortName }}
                  </span>
                  <span class="text-[11px] font-bold text-indigo-600">{{ m.category }}</span>
                </div>
                <div class="font-bold text-sm text-slate-900">{{ m.title }}</div>
                <div class="font-mono text-[11px] text-slate-500 truncate">{{ m.shareUrl }} <span v-if="m.passcode">码:{{ m.passcode }}</span></div>
                <div class="flex items-center gap-3 text-[11px] text-slate-400">
                  <span class="inline-flex items-center gap-0.5"><Eye class="w-3 h-3" /> {{ m.viewsCount }}</span>
                  <span class="inline-flex items-center gap-0.5"><Download class="w-3 h-3" /> {{ m.savesCount }}</span>
                </div>
              </div>
            </div>
          </label>
        </div>
      </section>

      <!-- Right: Merge Group Builder + Existing Merge Groups -->
      <div class="lg:col-span-6 space-y-5">
        <section class="studio-card p-5 space-y-3.5 border-indigo-200 bg-indigo-50/20">
          <div class="font-extrabold text-base text-slate-900 flex items-center gap-2">
            <Combine class="w-5 h-5 text-indigo-600" />
            合并成合集
          </div>

          <div class="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <div>
              <label class="block text-xs font-bold text-slate-600 mb-1">分类</label>
              <input v-model="mergeCategory" type="text" class="w-full px-3 py-2 rounded-xl border border-[#DFDBD2] bg-white text-xs font-bold" />
            </div>
            <div class="sm:col-span-2">
              <label class="block text-xs font-bold text-slate-600 mb-1">标题模板，可用 {category}、{firstTitle}、{count}</label>
              <input v-model="titleTemplate" type="text" class="w-full px-3 py-2 rounded-xl border border-[#DFDBD2] bg-white text-xs" />
            </div>
          </div>

          <div class="rounded-xl bg-white border border-indigo-200 p-3 text-xs space-y-1">
            <div class="text-[11px] font-bold text-indigo-700 flex items-center gap-1"><Sparkles class="w-3.5 h-3.5" /> 标题预览</div>
            <div class="font-extrabold text-slate-900">{{ previewMergedTitle }}</div>
          </div>

          <button
            type="button"
            data-testid="create-merge-group-btn"
            :disabled="merging || selectedMatIds.length < 2"
            class="w-full py-3 rounded-2xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white font-extrabold text-sm inline-flex items-center justify-center gap-2 shadow-md"
            @click="handleCreateMergeGroup"
          >
            <Combine class="w-4 h-4" />
            {{ merging ? '正在生成合集...' : `合并 ${selectedMatIds.length} 条素材` }}
          </button>
        </section>

        <!-- Saved Merge Groups -->
        <section class="studio-card p-5 space-y-3" data-testid="push-merge-groups-list">
          <h3 class="font-extrabold text-sm text-slate-900">合集（{{ mergeGroups.length }}）</h3>
          <div v-for="g in mergeGroups" :key="g.id" class="rounded-2xl border border-[#EAE6DF] bg-[#FAF9F6] p-4 space-y-2.5">
            <div class="flex items-start justify-between gap-2">
              <div class="min-w-0">
                <div class="flex items-center gap-1.5">
                  <span class="px-2 py-0.5 rounded-md bg-indigo-100 text-indigo-800 text-[10px] font-extrabold">{{ g.materialCount }} 条</span>
                  <span class="text-[11px] text-slate-500">已发 {{ g.pushedCount }} 次</span>
                </div>
                <div class="font-extrabold text-sm text-slate-900 mt-1">{{ g.mergedTitle }}</div>
              </div>
              <button type="button" class="text-slate-400 hover:text-rose-600" @click="handleDeleteGroup(g.id)">
                <Trash2 class="w-4 h-4" />
              </button>
            </div>
            <pre class="text-[11px] text-slate-600 whitespace-pre-wrap bg-white rounded-xl border border-[#EAE6DF] p-2.5 max-h-28 overflow-y-auto font-sans">{{ g.mergedContent }}</pre>
            <div class="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <button
                type="button"
                :data-testid="`push-merge-group-${g.id}`"
                class="py-2 px-3 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs inline-flex items-center justify-center gap-1"
                @click="handlePushGroupToTarget(g, 'desktop')"
              >
                <Send class="w-3.5 h-3.5" /> 电脑发帖
              </button>
              <button
                type="button"
                class="py-2 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs inline-flex items-center justify-center gap-1"
                @click="handlePushGroupToTarget(g, 'mobile')"
              >
                <Smartphone class="w-3.5 h-3.5" /> 手机发帖
              </button>
              <button
                type="button"
                class="py-2 px-3 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-bold text-xs inline-flex items-center justify-center gap-1"
                @click="handlePushGroupToTarget(g, 'qq')"
              >
                <MessageSquare class="w-3.5 h-3.5 text-amber-300" /> QQ 群发
              </button>
            </div>
          </div>
        </section>
      </div>
    </div>
  </div>
</template>
