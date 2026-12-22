<script setup lang="ts">
import { onMounted, ref, watch } from 'vue';
import type { AppSettings, NavPageKey, SpeedProfile } from '@shared/types';
import { api } from '@/api/client';
import { useToast } from '@/composables/useToast';
import PageGuideBanner from '@/components/PageGuideBanner.vue';
import {
  Save,
  Plus,
  X,
  ArrowRight,
  Trash2,
  Wifi,
  Sparkles,
  Info,
  Send,
  Crown,
  Upload,
  Star,
  Image as ImageIcon,
  RefreshCw,
  Loader2,
} from 'lucide-vue-next';
import { formatBytes } from '@/constants/drives';
import { useLicense } from '@/composables/useLicense';
import { useWorkspaceMode } from '@/composables/useWorkspaceMode';
import { useAppUpdater } from '@/composables/useAppUpdater';
import { isVipRequiredError } from '@/api/vipError';

const emit = defineEmits<{
  (e: 'navigate', page: NavPageKey): void;
  (e: 'openRights'): void;
}>();

const { licenseStatus, isVip, requireVipAction } = useLicense();
const { refreshWorkspaceMode } = useWorkspaceMode();
const { currentVersion, checkingUpdate, checkForUpdatesManual } = useAppUpdater();

type SettingTab =
  | 'transfer'
  | 'ad_clean'
  | 'ad_insert'
  | 'rename'
  | 'share'
  | 'share_domain'
  | 'random_delay'
  | 'pansou'
  | 'ai'
  | 'scrape'
  | 'category_about'
  | 'push_ext';

const toast = useToast();
const activeTab = ref<SettingTab>('transfer');
const settings = ref<AppSettings | null>(null);
const saving = ref(false);

const newAdKeyword = ref('');
const newAdExt = ref('');
const newWhitelist = ref('');
const newCategory = ref('');
const newPanSouName = ref('');
const newPanSouUrl = ref('');
const testingPanSouId = ref('');
const uploadingPromoImg = ref(false);
const settingsImgInputRef = ref<HTMLInputElement | null>(null);

const sampleFilename = ref('【关注公众号免费领】[加V:movie888]沙丘2_4K蓝光原盘.mkv');
const previewResult = ref<{ originalName: string; newName: string; changed: boolean; matchedRules: string[] } | null>(null);

const tabs: Array<{ id: SettingTab; label: string; short: string }> = [
  { id: 'transfer', label: '1. 转存配置', short: '转存配置' },
  { id: 'ad_clean', label: '2. 广告清理规则', short: '广告清理' },
  { id: 'ad_insert', label: '3. 广告植入模板', short: '广告植入' },
  { id: 'rename', label: '4. 重命名规则', short: '重命名' },
  { id: 'share', label: '5. 分享设置', short: '分享设置' },
  { id: 'share_domain', label: '6. 分享域名', short: '分享域名' },
  { id: 'random_delay', label: '7. 防风控延时', short: '防风控延时' },
  { id: 'pansou', label: '8. 盘搜源配置', short: '盘搜源' },
  { id: 'ai', label: '9. AI 模型配置', short: 'AI 模型' },
  { id: 'scrape', label: '10. 刮削配置', short: '刮削配置' },
  { id: 'category_about', label: '11. 分类与关于', short: '分类与关于' },
  { id: 'push_ext', label: '12. 多平台分发设置', short: '分发设置' },
];

const speedCards: Array<{ id: SpeedProfile; emoji: string; title: string; desc: string; min: number; max: number; rpm: number }> = [
  { id: 'safe', emoji: '🐢', title: '保守防封（推荐新手）', desc: '模拟真人慢速操作，主力号最稳妥', min: 1500, max: 3500, rpm: 15 },
  { id: 'balanced', emoji: '⚡', title: '均衡日常', desc: '速度与安全兼顾，适合日常批量更新', min: 600, max: 1800, rpm: 30 },
  { id: 'fast', emoji: '🚀', title: '极速批量', desc: '高频批量整理资源库，速度拉满', min: 200, max: 600, rpm: 60 },
];

async function loadSettings() {
  const res = await api.getSettings();
  settings.value = res.settings;
  await runRenamePreview();
}

async function runRenamePreview() {
  if (!sampleFilename.value.trim()) return;
  try {
    previewResult.value = await api.previewRenameSample(sampleFilename.value, settings.value?.renameRules);
  } catch {
    // ignore
  }
}

watch(sampleFilename, () => {
  void runRenamePreview();
});

function pickSpeedPreset(card: (typeof speedCards)[number]) {
  if (!settings.value) return;
  settings.value.speedProfile = card.id;
  settings.value.delayMinMs = card.min;
  settings.value.delayMaxMs = card.max;
  settings.value.accountRateLimitPerMin = card.rpm;
}

function addPromoTemplate() {
  if (!settings.value) return;
  settings.value.promoTemplates.push({
    id: `tpl_${Date.now()}`,
    name: '新文本推广模板',
    type: 'text',
    fileName: '更多精选资源说明.txt',
    content: '感谢保存！欢迎收藏更新页，失效私信补链。',
    isDefault: false,
    position: 'top',
  });
}

function openSettingsImagePicker() {
  if (!requireVipAction('图片广告植入')) return;
  settingsImgInputRef.value?.click();
}

async function handleSettingsImageUpload(ev: Event) {
  if (!settings.value) return;
  const input = ev.target as HTMLInputElement;
  const files = Array.from(input.files || []);
  if (files.length === 0) return;

  if (!requireVipAction('图片广告植入')) {
    input.value = '';
    return;
  }

  uploadingPromoImg.value = true;
  try {
    for (const file of files) {
      if (!/\.(png|jpe?g|webp)$/i.test(file.name) && !/^image\/(png|jpeg|webp)$/i.test(file.type)) {
        toast.error(`「${file.name}」仅支持 PNG / JPG / WebP 格式`);
        continue;
      }
      if (file.size > 10 * 1024 * 1024) {
        toast.error(`「${file.name}」超过 10 MB，请压缩后再上传`);
        continue;
      }
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(new Error('读取图片失败'));
        reader.readAsDataURL(file);
      });
      const res = await api.uploadPromoImage({
        fileName: file.name,
        base64: dataUrl,
        mimeType: file.type,
        saveAsTemplate: true,
        setAsDefault: !settings.value.promoTemplates.some((t) => t.type === 'image'),
      });
      if (res.template) {
        settings.value.promoTemplates.unshift(res.template);
      }
      toast.success(res.message);
    }
  } catch (err: any) {
    if (!isVipRequiredError(err)) {
      toast.error(err.message || '图片上传失败');
    }
  } finally {
    uploadingPromoImg.value = false;
    input.value = '';
  }
}

function markDefaultImage(tplId: string) {
  if (!settings.value) return;
  for (const t of settings.value.promoTemplates) {
    if (t.type === 'image') t.isDefault = t.id === tplId;
  }
  toast.info('已切换默认推广图，记得点右上角「保存全部设置」生效');
}

function addPanSouSource() {
  if (!settings.value || !newPanSouUrl.value.trim()) return;
  settings.value.pansouSources.push({
    id: `ps_${Date.now()}`,
    name: newPanSouName.value.trim() || '自定义盘搜源',
    url: newPanSouUrl.value.trim(),
    enabled: true,
    lastStatus: '待测通',
  });
  newPanSouName.value = '';
  newPanSouUrl.value = '';
}

async function testPanSou(src: AppSettings['pansouSources'][number]) {
  testingPanSouId.value = src.id;
  try {
    const res = await api.testPanSouUrl(src.url);
    src.lastStatus = res.message;
    if (res.ok) toast.success(res.message);
    else toast.error(res.message);
  } finally {
    testingPanSouId.value = '';
  }
}

async function saveAllSettings() {
  if (!settings.value) return;
  saving.value = true;
  try {
    const payload = {
      ...settings.value,
      hideDemoDataPreference: settings.value.hideDemoData ? ('hide' as const) : ('show' as const),
    };
    const res = await api.updateSettings(payload);
    settings.value = res.settings;
    await refreshWorkspaceMode(true);
    toast.success(res.message);
  } catch (err: any) {
    toast.error(err.message);
  } finally {
    saving.value = false;
  }
}

onMounted(() => {
  void loadSettings();
});
</script>

<template>
  <div class="space-y-6 max-w-6xl mx-auto" data-testid="settings-view">
    <PageGuideBanner
      page-key="settings"
      purpose="完整 11 项专业设置中心：涵盖转存策略、广告词库、推广模板、重命名规则、分享域名、防风控延时、盘搜源、AI 与刮削配置。"
      :steps="['新手不用改，全部 11 项均已按最佳默认值配好', '老手可按左侧 11 个专业分类精细调参（含精确毫秒延时与外部 API）', '修改后点右上角或底部「保存全部设置」立即持久化生效']"
    />

    <div class="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
      <div>
        <h1 class="text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-tight">专业设置中心（12 项完整配置）</h1>
        <p class="text-sm text-slate-500 mt-1">完整保留盘了嘛工作台全部专业配置能力，零精简；同时为小白保留默认最优推荐值。</p>
      </div>
      <div class="flex flex-wrap items-center gap-2.5 shrink-0">
        <div class="inline-flex items-center gap-2 px-3 py-2 rounded-2xl bg-[#FCFBF7] border border-[#E2DAC9]">
          <span
            data-testid="settings-app-version"
            class="text-xs font-extrabold font-mono text-[#1254CC]"
          >
            当前版本 v{{ currentVersion }}
          </span>
          <button
            type="button"
            data-testid="settings-check-update-btn"
            :disabled="checkingUpdate"
            class="px-3 py-1 rounded-xl bg-[#EEF4FF] hover:bg-blue-100 border border-[#BFDBFE] text-[#1254CC] disabled:opacity-60 text-xs font-extrabold inline-flex items-center gap-1 transition cursor-pointer"
            @click="checkForUpdatesManual"
          >
            <Loader2 v-if="checkingUpdate" class="w-3.5 h-3.5 animate-spin" />
            <RefreshCw v-else class="w-3.5 h-3.5" />
            <span>{{ checkingUpdate ? '检查中...' : '检查更新' }}</span>
          </button>
        </div>
        <button
          type="button"
          data-testid="save-settings-btn"
          :disabled="saving"
          class="px-6 py-3 rounded-2xl bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white font-extrabold text-sm inline-flex items-center gap-2 shadow-lg shadow-blue-600/20 shrink-0"
          @click="saveAllSettings"
        >
          <Save class="w-4 h-4" />
          {{ saving ? '保存中...' : '保存全部设置' }}
        </button>
      </div>
    </div>

    <div v-if="settings" class="grid grid-cols-1 lg:grid-cols-12 gap-5" data-testid="settings-panel">
      <!-- 11 Tabs Left Menu -->
      <aside class="lg:col-span-3 studio-card p-2.5 flex lg:flex-col gap-1 overflow-x-auto lg:overflow-visible self-start">
        <button
          v-for="tab in tabs"
          :key="tab.id"
          type="button"
          :data-testid="`setting-tab-${tab.id}`"
          class="px-3.5 py-2.5 rounded-xl text-left text-xs font-bold whitespace-nowrap transition"
          :class="activeTab === tab.id ? 'bg-blue-600 text-white shadow-sm' : 'text-slate-600 hover:bg-[#FAF9F6]'"
          @click="activeTab = tab.id"
        >
          {{ tab.label }}
        </button>
      </aside>

      <!-- Active Tab Panel -->
      <section class="lg:col-span-9 studio-card p-5 sm:p-6 space-y-5">
        <!-- 1. TransferConfig -->
        <div v-if="activeTab === 'transfer'" class="space-y-4">
          <h2 class="text-lg font-extrabold text-slate-900">1. 转存配置（SettingTransferConfig）</h2>
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label class="block text-xs font-bold text-slate-600 mb-1">重名文件处理策略</label>
              <select v-model="settings.transferConflictStrategy" class="w-full px-3.5 py-2.5 rounded-xl border border-[#DFDBD2] bg-white text-sm font-semibold">
                <option value="skip">自动跳过已存在文件（推荐）</option>
                <option value="overwrite">覆盖已有文件</option>
                <option value="rename">自动加序号重命名保存</option>
              </select>
            </div>
            <div>
              <label class="block text-xs font-bold text-slate-600 mb-1">默认批量转存并发数</label>
              <input v-model.number="settings.transferConcurrency" type="number" min="1" max="10" class="w-full px-3.5 py-2.5 rounded-xl border border-[#DFDBD2] text-sm font-bold" />
            </div>
          </div>
          <div>
            <label class="block text-xs font-bold text-slate-600 mb-1">默认保存路径模板（支持 {YYYY-MM} / {YYYY-MM-DD} / {分类} / {原文件夹名}）</label>
            <input v-model="settings.transferPathTemplate" type="text" class="w-full px-3.5 py-2.5 rounded-xl border border-[#DFDBD2] font-mono text-sm" />
          </div>
          <div>
            <label class="block text-xs font-bold text-slate-600 mb-1">一键转链默认目标目录</label>
            <input v-model="settings.lastTargetDir" type="text" class="w-full px-3.5 py-2.5 rounded-xl border border-[#DFDBD2] text-sm" />
          </div>
          <label class="flex items-start gap-2.5 p-3.5 rounded-2xl bg-[#FAF9F6] border border-[#EAE6DF] cursor-pointer">
            <input v-model="settings.hideDemoData" type="checkbox" class="mt-0.5 rounded text-blue-600" />
            <div>
              <div class="text-xs font-extrabold text-slate-900">绑定真实网盘后默认隐藏体验沙盒演示数据（hideDemoData）</div>
              <div class="text-[11px] text-slate-500 mt-0.5">开启后全站仅展示你的真实账号、真实分享与真实任务记录；取消勾选或点击顶部「显示体验沙盒」可随时切回演练数据。</div>
            </div>
          </label>
        </div>

        <!-- 2. AdClean -->
        <div v-else-if="activeTab === 'ad_clean'" class="space-y-4">
          <h2 class="text-lg font-extrabold text-slate-900">2. 广告清理规则（SettingAdClean）</h2>
          <div class="space-y-2">
            <label class="block text-xs font-bold text-slate-600">广告拦截关键词</label>
            <div class="flex flex-wrap gap-1.5">
              <span v-for="kw in settings.adKeywords" :key="kw" class="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-rose-50 border border-rose-200 text-rose-800 text-xs font-bold">
                {{ kw }}
                <button type="button" @click="settings.adKeywords = settings.adKeywords.filter((k) => k !== kw)"><X class="w-3 h-3" /></button>
              </span>
            </div>
            <div class="flex gap-2 max-w-md">
              <input v-model="newAdKeyword" type="text" placeholder="添加广告关键词" class="flex-1 px-3 py-2 rounded-xl border border-[#DFDBD2] text-xs" @keyup.enter="newAdKeyword.trim() && settings.adKeywords.push(newAdKeyword.trim()); newAdKeyword = ''" />
              <button type="button" class="px-3.5 py-2 rounded-xl bg-slate-900 text-white text-xs font-bold" @click="newAdKeyword.trim() && settings.adKeywords.push(newAdKeyword.trim()); newAdKeyword = ''">添加</button>
            </div>
          </div>

          <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div class="space-y-2">
              <label class="block text-xs font-bold text-slate-600">广告文件危险后缀</label>
              <div class="flex flex-wrap gap-1.5">
                <span v-for="ext in settings.adExtensions" :key="ext" class="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 text-xs font-mono font-bold">
                  {{ ext }}
                  <button type="button" @click="settings.adExtensions = settings.adExtensions.filter((e) => e !== ext)"><X class="w-3 h-3" /></button>
                </span>
              </div>
              <div class="flex gap-2">
                <input v-model="newAdExt" type="text" placeholder="如 .exe" class="flex-1 px-3 py-1.5 rounded-xl border border-[#DFDBD2] text-xs font-mono" />
                <button type="button" class="px-3 py-1.5 rounded-xl bg-slate-900 text-white text-xs font-bold" @click="newAdExt.trim() && settings.adExtensions.push(newAdExt.trim()); newAdExt = ''">加后缀</button>
              </div>
            </div>

            <div>
              <label class="block text-xs font-bold text-slate-600 mb-1">二维码广告小图体积阈值（KB）</label>
              <input v-model.number="settings.adMaxImageKb" type="number" min="50" max="2048" class="w-full px-3.5 py-2.5 rounded-xl border border-[#DFDBD2] text-sm font-bold" />
              <p class="text-[11px] text-slate-400 mt-1">小于此体积且命中引流特征的图片将被判为二维码广告。</p>
            </div>
          </div>

          <div class="space-y-2">
            <label class="block text-xs font-bold text-slate-600">防误删白名单关键词（命中则绝不删除）</label>
            <div class="flex flex-wrap gap-1.5">
              <span v-for="w in settings.adWhitelist" :key="w" class="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-bold">
                {{ w }}
                <button type="button" @click="settings.adWhitelist = settings.adWhitelist.filter((x) => x !== w)"><X class="w-3 h-3" /></button>
              </span>
            </div>
            <div class="flex gap-2 max-w-md">
              <input v-model="newWhitelist" type="text" placeholder="添加白名单词（如：中英字幕）" class="flex-1 px-3 py-2 rounded-xl border border-[#DFDBD2] text-xs" />
              <button type="button" class="px-3.5 py-2 rounded-xl bg-emerald-600 text-white text-xs font-bold" @click="newWhitelist.trim() && settings.adWhitelist.push(newWhitelist.trim()); newWhitelist = ''">添加</button>
            </div>
          </div>
        </div>

        <!-- 3. AdInsert -->
        <div v-else-if="activeTab === 'ad_insert'" class="space-y-4">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <h2 class="text-lg font-extrabold text-slate-900">3. 广告植入模板（文本 + 真实图片）</h2>
            <div class="flex items-center gap-2">
              <input
                ref="settingsImgInputRef"
                type="file"
                accept="image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp"
                multiple
                class="hidden"
                @change="handleSettingsImageUpload"
              />
              <button
                type="button"
                data-testid="settings-upload-promo-img-btn"
                :disabled="uploadingPromoImg"
                class="px-3.5 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-white text-xs font-bold inline-flex items-center gap-1"
                @click="openSettingsImagePicker"
              >
                <Upload class="w-3.5 h-3.5" /> {{ uploadingPromoImg ? '上传中...' : '上传推广图片（≤10MB）' }}
              </button>
              <button type="button" class="px-3.5 py-1.5 rounded-xl bg-blue-600 text-white text-xs font-bold inline-flex items-center gap-1" @click="addPromoTemplate">
                <Plus class="w-3.5 h-3.5" /> 新增文本模板
              </button>
            </div>
          </div>

          <!-- Default insert mode -->
          <div class="rounded-2xl bg-[#FAF9F6] border border-[#EAE6DF] p-4 space-y-2">
            <div class="text-xs font-bold text-slate-700">默认植入方式（一键转链与文件管理器自动生效）</div>
            <div class="flex flex-wrap gap-2">
              <button
                type="button"
                class="px-3.5 py-2 rounded-xl text-xs font-extrabold border transition"
                :class="settings.promoInsertMode === 'text' ? 'bg-blue-600 text-white border-blue-600' : 'bg-white text-slate-700 border-[#DFDBD2]'"
                @click="settings.promoInsertMode = 'text'"
              >
                📝 仅文本广告
              </button>
              <button
                type="button"
                class="px-3.5 py-2 rounded-xl text-xs font-extrabold border transition"
                :class="settings.promoInsertMode === 'image' ? 'bg-amber-500 text-white border-amber-500' : 'bg-white text-slate-700 border-[#DFDBD2]'"
                @click="settings.promoInsertMode = 'image'"
              >
                🖼️ 仅图片广告（二维码/海报）
              </button>
              <button
                type="button"
                class="px-3.5 py-2 rounded-xl text-xs font-extrabold border transition"
                :class="settings.promoInsertMode === 'both' ? 'bg-indigo-600 text-white border-indigo-600' : 'bg-white text-slate-700 border-[#DFDBD2]'"
                @click="settings.promoInsertMode = 'both'"
              >
                ✨ 图文同时植入
              </button>
            </div>
          </div>

          <div class="grid grid-cols-1 gap-3">
            <div v-for="(tpl, idx) in settings.promoTemplates" :key="tpl.id" class="rounded-2xl bg-[#FAF9F6] border border-[#EAE6DF] p-4 space-y-2.5">
              <div v-if="tpl.type === 'image'" class="flex flex-wrap sm:flex-nowrap items-start gap-3.5">
                <img
                  :src="tpl.imageUrl || `/api/promo/assets/${tpl.imageAssetId}`"
                  :alt="tpl.fileName"
                  class="w-20 h-20 rounded-xl object-cover border border-amber-200 bg-white shrink-0"
                />
                <div class="flex-1 min-w-0 space-y-2">
                  <div class="flex items-center gap-2 flex-wrap">
                    <span class="px-2 py-0.5 rounded-full bg-amber-100 text-amber-900 text-[10px] font-extrabold inline-flex items-center gap-1">
                      <ImageIcon class="w-3 h-3" /> 图片推广素材
                    </span>
                    <span v-if="tpl.isDefault" class="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[10px] font-extrabold">默认推广图</span>
                    <span class="text-[11px] font-mono text-slate-400">{{ formatBytes(tpl.sizeBytes || 0) }}</span>
                  </div>
                  <div class="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <input v-model="tpl.name" type="text" placeholder="模板名称" class="px-3 py-1.5 rounded-xl border border-[#DFDBD2] bg-white text-xs font-bold" />
                    <input v-model="tpl.fileName" type="text" placeholder="扫码进资源群.png" class="px-3 py-1.5 rounded-xl border border-[#DFDBD2] bg-white text-xs font-semibold" />
                    <div class="flex items-center gap-1.5">
                      <button type="button" class="flex-1 px-2.5 py-1.5 rounded-xl bg-amber-50 hover:bg-amber-100 border border-amber-200 text-amber-800 text-xs font-bold inline-flex items-center justify-center gap-1" @click="markDefaultImage(tpl.id)">
                        <Star class="w-3.5 h-3.5" /> 设为默认
                      </button>
                      <button type="button" class="p-1.5 text-slate-400 hover:text-rose-600" @click="settings.promoTemplates.splice(idx, 1)">
                        <Trash2 class="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                </div>
              </div>
              <template v-else>
                <div class="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <input v-model="tpl.name" type="text" placeholder="模板名称" class="px-3 py-1.5 rounded-xl border border-[#DFDBD2] bg-white text-xs font-bold" />
                  <input v-model="tpl.fileName" type="text" placeholder="植入文件名" class="px-3 py-1.5 rounded-xl border border-[#DFDBD2] bg-white text-xs" />
                  <div class="flex gap-2">
                    <select v-model="tpl.position" class="flex-1 px-2.5 py-1.5 rounded-xl border border-[#DFDBD2] bg-white text-xs font-bold">
                      <option value="top">仅顶层目录</option>
                      <option value="recursive">递归全部子目录</option>
                    </select>
                    <button v-if="settings.promoTemplates.length > 1" type="button" class="p-1.5 text-slate-400 hover:text-rose-600" @click="settings.promoTemplates.splice(idx, 1)">
                      <Trash2 class="w-4 h-4" />
                    </button>
                  </div>
                </div>
                <textarea v-model="tpl.content" rows="3" class="w-full px-3 py-2 rounded-xl border border-[#DFDBD2] bg-white text-xs" />
              </template>
            </div>
          </div>
        </div>

        <!-- 4. Rename -->
        <div v-else-if="activeTab === 'rename'" class="space-y-4">
          <h2 class="text-lg font-extrabold text-slate-900">4. 重命名规则库与实时测试器（SettingRename）</h2>
          <div class="space-y-2">
            <label v-for="rule in settings.renameRules" :key="rule.id" class="flex items-start gap-2.5 rounded-xl bg-[#FAF9F6] border border-[#EAE6DF] p-3 text-xs cursor-pointer">
              <input v-model="rule.enabled" type="checkbox" class="mt-0.5 rounded text-blue-600" @change="runRenamePreview" />
              <div class="min-w-0 flex-1">
                <div class="font-bold text-slate-800">{{ rule.label }}</div>
                <div class="font-mono text-[11px] text-slate-400 truncate mt-0.5">{{ rule.pattern }}</div>
              </div>
            </label>
          </div>
          <div class="rounded-2xl border border-indigo-200 bg-indigo-50/30 p-4 space-y-2.5">
            <div class="text-xs font-extrabold text-indigo-900">实时测试预览器</div>
            <input v-model="sampleFilename" type="text" class="w-full px-3.5 py-2 rounded-xl border border-[#DFDBD2] bg-white text-xs" />
            <div v-if="previewResult" class="flex flex-wrap items-center gap-2 text-xs">
              <span class="line-through text-rose-600">{{ previewResult.originalName }}</span>
              <ArrowRight class="w-3.5 h-3.5 text-slate-400" />
              <span class="font-extrabold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2.5 py-1 rounded-lg">{{ previewResult.newName }}</span>
            </div>
          </div>
        </div>

        <!-- 5. Share -->
        <div v-else-if="activeTab === 'share'" class="space-y-4">
          <h2 class="text-lg font-extrabold text-slate-900">5. 分享设置（SettingShare）</h2>
          <div class="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
            <div>
              <label class="block text-xs font-bold text-slate-600 mb-1">默认有效期</label>
              <select v-model.number="settings.defaultShareExpireDays" class="w-full px-3 py-2.5 rounded-xl border border-[#DFDBD2] bg-white text-xs font-bold">
                <option :value="0">永久有效</option>
                <option :value="1">1 天</option>
                <option :value="7">7 天</option>
                <option :value="30">30 天</option>
              </select>
            </div>
            <div>
              <label class="block text-xs font-bold text-slate-600 mb-1">默认提取码策略</label>
              <select v-model="settings.defaultSharePasscodeMode" class="w-full px-3 py-2.5 rounded-xl border border-[#DFDBD2] bg-white text-xs font-bold">
                <option value="random">随机 4 位提取码</option>
                <option value="none">无提取码公开</option>
                <option value="custom">自定义统一码</option>
              </select>
            </div>
            <div>
              <label class="block text-xs font-bold text-slate-600 mb-1">自定义统一提取码</label>
              <input v-model="settings.defaultShareCustomPasscode" type="text" maxlength="4" class="w-full px-3 py-2.5 rounded-xl border border-[#DFDBD2] text-xs font-mono" />
            </div>
          </div>
          <div>
            <label class="block text-xs font-bold text-slate-600 mb-1">成品推广文案导出模板（&#123;&#123;LINKS&#125;&#125; 自动替换）</label>
            <textarea v-model="settings.promoCopyTemplate" rows="5" class="w-full px-3.5 py-2.5 rounded-xl border border-[#DFDBD2] text-xs" />
          </div>
        </div>

        <!-- 6. ShareDomain -->
        <div v-else-if="activeTab === 'share_domain'" class="space-y-4">
          <h2 class="text-lg font-extrabold text-slate-900">6. 分享域名设置（SettingShareDomain）</h2>
          <p class="text-xs text-slate-500">用于配置防红跳转域名或自定义短链展示前缀，导出的推广链接将自动按自定义域名美化展示。</p>
          <div>
            <label class="block text-xs font-bold text-slate-600 mb-1">自定义防红 / 短链域名（选填）</label>
            <input v-model="settings.customShareDomain" type="url" placeholder="例如：https://go.yourdomain.com" class="w-full px-4 py-2.5 rounded-xl border border-[#DFDBD2] text-sm font-mono" />
          </div>
          <label class="inline-flex items-center gap-2 text-xs font-bold text-slate-700 cursor-pointer">
            <input v-model="settings.enableShortDomainDisplay" type="checkbox" class="rounded text-blue-600" />
            导出推广文案时启用自定义域名防红展示
          </label>
        </div>

        <!-- 7. RandomDelayConfig -->
        <div v-else-if="activeTab === 'random_delay'" class="space-y-5">
          <h2 class="text-lg font-extrabold text-slate-900">7. 防风控随机延时（RandomDelayConfig）</h2>
          <div class="grid grid-cols-1 md:grid-cols-3 gap-3">
            <button
              v-for="card in speedCards"
              :key="card.id"
              type="button"
              class="text-left p-4 rounded-2xl border-2 transition space-y-1"
              :class="settings.speedProfile === card.id ? 'border-blue-600 bg-blue-50/50' : 'border-[#EAE6DF] bg-[#FAF9F6]'"
              @click="pickSpeedPreset(card)"
            >
              <div class="text-2xl">{{ card.emoji }}</div>
              <div class="font-extrabold text-sm text-slate-900">{{ card.title }}</div>
              <p class="text-xs text-slate-500">{{ card.desc }}</p>
            </button>
          </div>

          <div class="rounded-2xl bg-[#FAF9F6] border border-[#EAE6DF] p-4 grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label class="block text-xs font-bold text-slate-600 mb-1">最小随机延时（毫秒 ms）</label>
              <input v-model.number="settings.delayMinMs" type="number" min="0" step="100" class="w-full px-3 py-2 rounded-xl border border-[#DFDBD2] bg-white text-sm font-mono font-bold" />
            </div>
            <div>
              <label class="block text-xs font-bold text-slate-600 mb-1">最大随机延时（毫秒 ms）</label>
              <input v-model.number="settings.delayMaxMs" type="number" min="100" step="100" class="w-full px-3 py-2 rounded-xl border border-[#DFDBD2] bg-white text-sm font-mono font-bold" />
            </div>
            <div>
              <label class="block text-xs font-bold text-slate-600 mb-1">单账号每分钟频控上限（次/分）</label>
              <input v-model.number="settings.accountRateLimitPerMin" type="number" min="1" max="120" class="w-full px-3 py-2 rounded-xl border border-[#DFDBD2] bg-white text-sm font-mono font-bold" />
            </div>
          </div>
        </div>

        <!-- 8. PanSou -->
        <div v-else-if="activeTab === 'pansou'" class="space-y-4">
          <h2 class="text-lg font-extrabold text-slate-900">8. 盘搜源配置（SettingPanSou）</h2>
          <div>
            <label class="block text-xs font-bold text-slate-600 mb-1">主外部盘搜接口地址（可选，留空默认使用内置精选源）</label>
            <input v-model="settings.pansouApiUrl" type="url" placeholder="https://your-pansou.example/api/search" class="w-full px-3.5 py-2.5 rounded-xl border border-[#DFDBD2] text-sm font-mono" />
          </div>

          <div class="space-y-2">
            <div class="text-xs font-bold text-slate-600">多盘搜接口源管理与一键测通</div>
            <div v-for="(src, idx) in settings.pansouSources" :key="src.id" class="rounded-xl bg-[#FAF9F6] border border-[#EAE6DF] p-3 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div class="flex items-center gap-2 min-w-0 flex-1">
                <input v-model="src.enabled" type="checkbox" class="rounded text-blue-600" />
                <div class="min-w-0">
                  <div class="flex items-center gap-1.5 flex-wrap">
                    <span class="font-bold text-slate-900">{{ src.name }}</span>
                    <span v-if="src.scene === 'exam' || src.url.includes('examcalenders.com')" class="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[10px] font-extrabold">默认考试资料源</span>
                    <span v-else-if="src.url.includes('pioz.cn')" class="px-2 py-0.5 rounded-full bg-blue-100 text-blue-800 text-[10px] font-extrabold">默认综合资源源</span>
                  </div>
                  <div class="font-mono text-slate-500 truncate">{{ src.url }}</div>
                </div>
              </div>
              <div class="flex items-center gap-2">
                <span class="text-[11px] font-bold text-emerald-700">{{ src.lastStatus || '就绪' }}</span>
                <button type="button" :disabled="testingPanSouId === src.id" class="px-3 py-1.5 rounded-lg bg-blue-50 text-blue-700 font-bold inline-flex items-center gap-1" @click="testPanSou(src)">
                  <Wifi class="w-3.5 h-3.5" /> 测通
                </button>
                <button v-if="idx > 0" type="button" class="text-slate-400 hover:text-rose-600" @click="settings.pansouSources.splice(idx, 1)">
                  <Trash2 class="w-4 h-4" />
                </button>
              </div>
            </div>
            <div class="grid grid-cols-1 sm:grid-cols-12 gap-2 pt-1">
              <input v-model="newPanSouName" type="text" placeholder="新源名称" class="sm:col-span-4 px-3 py-2 rounded-xl border border-[#DFDBD2] text-xs" />
              <input v-model="newPanSouUrl" type="url" placeholder="https://api.example.com/search" class="sm:col-span-6 px-3 py-2 rounded-xl border border-[#DFDBD2] text-xs font-mono" />
              <button type="button" class="sm:col-span-2 py-2 rounded-xl bg-slate-900 text-white font-bold text-xs" @click="addPanSouSource">添加源</button>
            </div>
          </div>
        </div>

        <!-- 9. AI -->
        <div v-else-if="activeTab === 'ai'" class="space-y-4">
          <h2 class="text-lg font-extrabold text-slate-900">9. AI 模型配置（SettingAi）</h2>
          <div class="rounded-2xl bg-emerald-50 border border-emerald-200 px-4 py-3 text-xs text-emerald-900 flex items-center gap-2 font-semibold">
            <Sparkles class="w-4 h-4 text-emerald-600 shrink-0" />
            提示：本工作台全部基础功能 0 依赖大模型！仅「AI 智能整理」按需选配 OpenAI 兼容模型（如 DeepSeek / Qwen）；留空时自动使用内置高精度本地智能规则引擎。
          </div>
          <div class="space-y-3">
            <div>
              <label class="block text-xs font-bold text-slate-600 mb-1">OpenAI 兼容 Base URL</label>
              <input v-model="settings.aiBaseUrl" type="url" placeholder="https://api.deepseek.com/v1" class="w-full px-3.5 py-2.5 rounded-xl border border-[#DFDBD2] text-sm font-mono" />
            </div>
            <div>
              <label class="block text-xs font-bold text-slate-600 mb-1">API Key（选填，仅保存在本机 SQLite）</label>
              <input v-model="settings.aiApiKey" type="password" placeholder="sk-..." class="w-full px-3.5 py-2.5 rounded-xl border border-[#DFDBD2] text-sm font-mono" />
            </div>
            <div>
              <label class="block text-xs font-bold text-slate-600 mb-1">模型名称</label>
              <input v-model="settings.aiModel" type="text" placeholder="deepseek-chat / qwen-plus / gpt-4o-mini" class="w-full px-3.5 py-2.5 rounded-xl border border-[#DFDBD2] text-sm font-mono" />
            </div>
          </div>
        </div>

        <!-- 10. Scrape -->
        <div v-else-if="activeTab === 'scrape'" class="space-y-4">
          <h2 class="text-lg font-extrabold text-slate-900">10. 影视刮削配置（SettingScrape）</h2>
          <p class="text-xs text-slate-500">支持配置 TMDB API Read Access Token 联网刮削电影/剧集封面与评分；未填时自动启用内置精选影视元数据库。</p>
          <div>
            <label class="block text-xs font-bold text-slate-600 mb-1">TMDB API Token（选填）</label>
            <input v-model="settings.tmdbApiToken" type="password" placeholder="eyJhbGciOiJIUzI1NiJ9..." class="w-full px-3.5 py-2.5 rounded-xl border border-[#DFDBD2] text-sm font-mono" />
          </div>
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label class="block text-xs font-bold text-slate-600 mb-1">元数据语言与区域</label>
              <select v-model="settings.scrapeRegion" class="w-full px-3.5 py-2.5 rounded-xl border border-[#DFDBD2] bg-white text-sm font-semibold">
                <option value="zh-CN">简体中文 (zh-CN)</option>
                <option value="zh-TW">繁体中文 (zh-TW)</option>
                <option value="en-US">English (en-US)</option>
              </select>
            </div>
            <div class="flex items-end pb-2">
              <label class="inline-flex items-center gap-2 text-xs font-bold text-slate-700 cursor-pointer">
                <input v-model="settings.enableCoverCache" type="checkbox" class="rounded text-blue-600" />
                启用本地封面元数据缓存
              </label>
            </div>
          </div>
        </div>

        <!-- 11. Category & Play & About -->
        <div v-else-if="activeTab === 'category_about'" class="space-y-5">
          <h2 class="text-lg font-extrabold text-slate-900">11. 分类配置、播放器与关于（CategoryConfig / SettingPlay / About）</h2>
          <div class="space-y-2">
            <label class="block text-xs font-bold text-slate-600">自定义资源分类标签</label>
            <div class="flex flex-wrap gap-1.5">
              <span v-for="c in settings.resourceCategories" :key="c" class="inline-flex items-center gap-1 px-3 py-1 rounded-full bg-blue-50 border border-blue-200 text-blue-800 text-xs font-bold">
                {{ c }}
                <button type="button" @click="settings.resourceCategories = settings.resourceCategories.filter((x) => x !== c)"><X class="w-3 h-3" /></button>
              </span>
            </div>
            <div class="flex gap-2 max-w-md">
              <input v-model="newCategory" type="text" placeholder="添加新分类（如：电子书）" class="flex-1 px-3 py-2 rounded-xl border border-[#DFDBD2] text-xs" />
              <button type="button" class="px-3.5 py-2 rounded-xl bg-blue-600 text-white text-xs font-bold" @click="newCategory.trim() && settings.resourceCategories.push(newCategory.trim()); newCategory = ''">添加</button>
            </div>
          </div>

          <div>
            <label class="block text-xs font-bold text-slate-600 mb-1">默认在线预览 / 外部调用播放器（SettingPlay）</label>
            <select v-model="settings.externalPlayer" class="w-full max-w-xs px-3.5 py-2.5 rounded-xl border border-[#DFDBD2] bg-white text-sm font-semibold">
              <option value="browser">内置网页在线预览（推荐）</option>
              <option value="iina">IINA (macOS)</option>
              <option value="vlc">VLC Media Player</option>
              <option value="potplayer">PotPlayer (Windows)</option>
            </select>
          </div>

          <div
            class="rounded-2xl border p-4 space-y-3"
            :class="isVip ? 'bg-[#FFFBEB] border-[#F8B800]' : 'bg-[#EEF4FF]/60 border-[#BFDBFE]'"
          >
            <div class="flex flex-wrap items-center justify-between gap-2">
              <div class="font-extrabold text-slate-900 flex items-center gap-1.5 text-sm">
                <Crown class="w-4 h-4" :class="isVip ? 'text-[#C47F00]' : 'text-[#1769F5]'" />
                {{ isVip ? '👑 盘了嘛 VIP（已激活全部 9 项升级版权益）' : '免费版 · VIP 激活码管理' }}
              </div>
              <button
                type="button"
                data-testid="settings-open-rights-btn"
                class="px-3.5 py-1.5 rounded-xl bg-[#1769F5] hover:bg-[#1254CC] text-white text-xs font-extrabold transition"
                @click="emit('openRights')"
              >
                {{ isVip ? '查看 VIP 权益 / 管理激活 →' : '输入 VIP 激活码解锁 →' }}
              </button>
            </div>
            <p class="text-xs text-slate-600">
              <template v-if="isVip">
                已于 {{ licenseStatus.activatedAt ? new Date(licenseStatus.activatedAt).toLocaleString('zh-CN', { hour12: false }) : '本机' }} 激活（激活码：<code>{{ licenseStatus.codeMasked || '***' }}</code>），多网盘不限账号、图片广告植入、文本原位转链、跨盘搬运、批量改名执行、监控追更、素材归并、AI 整理与开放 API 全部已解锁。
              </template>
              <template v-else>
                当前为免费版：单真实网盘账号、一键转链（含广告清理与基础去水印）、我的网盘、双源盘搜、链接测活与三端极速发永久免费；输入 VIP 激活码可立即解锁全部 9 项升级版功能。
              </template>
            </p>
          </div>

          <div class="rounded-2xl bg-[#FCFBF7] border border-[#E2DAC9] p-4 space-y-2 text-xs text-slate-600">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <div class="font-extrabold text-slate-900 flex items-center gap-1.5">
                <Info class="w-4 h-4 text-[#1769F5]" /> 关于盘了嘛工作台（Panlema Studio）
              </div>
              <button
                type="button"
                data-testid="settings-about-check-update-btn"
                :disabled="checkingUpdate"
                class="px-3.5 py-1.5 rounded-xl bg-[#EEF4FF] hover:bg-blue-100 border border-[#BFDBFE] text-[#1254CC] disabled:opacity-60 text-xs font-extrabold inline-flex items-center gap-1.5 transition cursor-pointer"
                @click="checkForUpdatesManual"
              >
                <Loader2 v-if="checkingUpdate" class="w-3.5 h-3.5 animate-spin" />
                <RefreshCw v-else class="w-3.5 h-3.5" />
                <span>{{ checkingUpdate ? '正在检查...' : '检查更新' }}</span>
              </button>
            </div>
            <div>版本：<strong>Panlema Studio v{{ currentVersion }}（全 11 板块开源桌面版）</strong> · MIT Open-Core 开源协议</div>
            <div>已完整覆盖 11 大功能板块、10 类网盘适配、22 个主流内容平台一键同步（覆盖 20+ 图文/社媒/知识/技术平台）、真实夸克/百度扫码登录、独立清理/植入/改名工作台、盘了嘛助手浏览器插件、交互式新人指引与开放 API。</div>
          </div>
        </div>

        <!-- 12. Push Distribution Exclusive Settings Shortcut -->
        <div v-else class="space-y-4">
          <h2 class="text-lg font-extrabold text-slate-900">12. 多平台分发快捷入口</h2>
          <p class="text-xs text-slate-600 leading-relaxed">
            多平台分发已全面重构为 4 大极简零配置工作台：电脑端走「盘了嘛助手」浏览器插件一键同步 22 个主流内容平台（覆盖 20+ 图文/社媒/知识/技术平台），手机端 2 步存图复制跳 App 发帖，QQ 群支持 3 步傻瓜群发（高级自动机器人可选折叠展开）。
          </p>
          <div class="flex flex-wrap gap-2.5">
            <button
              type="button"
              class="px-5 py-3 rounded-2xl bg-indigo-600 hover:bg-indigo-700 text-white font-extrabold text-sm inline-flex items-center gap-2 shadow-md"
              @click="emit('navigate', 'push_posts')"
            >
              <Send class="w-4 h-4" />
              电脑插件一键发帖 →
            </button>
            <button
              type="button"
              class="px-5 py-3 rounded-2xl bg-blue-600 hover:bg-blue-700 text-white font-extrabold text-sm inline-flex items-center gap-2 shadow-md"
              @click="emit('navigate', 'push_qq_groups')"
            >
              💬 QQ 群极速群发 →
            </button>
          </div>
        </div>
      </section>
    </div>
  </div>
</template>
