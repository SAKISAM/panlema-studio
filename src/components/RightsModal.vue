<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue';
import {
  Crown,
  CheckCircle2,
  Sparkles,
  ShieldCheck,
  X,
  KeyRound,
  AlertCircle,
  Loader2,
  Lock,
  LogOut,
  QrCode,
  ZoomIn,
  MessageCircle,
} from 'lucide-vue-next';
import BrandMark from '@/components/BrandMark.vue';
import { useLicense } from '@/composables/useLicense';
import { useToast } from '@/composables/useToast';

const props = defineProps<{
  visible: boolean;
  featureName?: string;
}>();

const emit = defineEmits<{
  (e: 'close'): void;
}>();

const { licenseStatus, isVip, vipFeatures, activateVip, deactivateVip } = useLicense();
const toast = useToast();

const TEACHER_QR_SRC = '/teacher-wecom-qr.png';

const codeInput = ref('');
const submitting = ref(false);
const deactivating = ref(false);
const errorMsg = ref('');
const showQrLightbox = ref(false);
const inputRef = ref<HTMLInputElement | null>(null);

const formattedActivatedAt = computed(() => {
  if (!licenseStatus.value.activatedAt) return '—';
  try {
    return new Date(licenseStatus.value.activatedAt).toLocaleString('zh-CN', {
      hour12: false,
    });
  } catch {
    return licenseStatus.value.activatedAt;
  }
});

watch(
  () => props.visible,
  (val) => {
    if (val) {
      errorMsg.value = '';
      codeInput.value = '';
      showQrLightbox.value = false;
      if (!isVip.value) {
        void nextTick(() => {
          inputRef.value?.focus();
        });
      }
    } else {
      showQrLightbox.value = false;
    }
  }
);

async function handleActivate() {
  const trimmed = codeInput.value.trim();
  if (!trimmed) {
    errorMsg.value = '请先输入 VIP 激活码后再点击解锁，或扫码添加网盘指导老师企业微信获取 VIP 激活码';
    return;
  }

  submitting.value = true;
  errorMsg.value = '';
  try {
    const res = await activateVip(trimmed);
    if (!res.ok) {
      errorMsg.value =
        res.error || '激活码无效，请核对后重试，或扫码添加网盘指导老师企业微信获取 VIP 激活码';
      return;
    }
    toast.success(res.message || '🎉 VIP 激活成功！全部 9 项升级版功能已解锁');
    codeInput.value = '';
    emit('close');
  } catch (err: any) {
    errorMsg.value = err?.message || '验证激活码时出现网络异常，请重试';
  } finally {
    submitting.value = false;
  }
}

async function handleDeactivate() {
  deactivating.value = true;
  try {
    const res = await deactivateVip();
    toast.info(res.message || '已取消本地 VIP 激活，恢复为免费版');
    emit('close');
  } catch (err: any) {
    toast.error(err?.message || '操作失败');
  } finally {
    deactivating.value = false;
  }
}
</script>

<template>
  <div
    v-if="visible"
    data-testid="rights-modal"
    class="panlema-modal-backdrop fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 backdrop-blur-xs"
    @click.self="emit('close')"
  >
    <div class="panlema-modal-panel bg-white rounded-3xl max-w-3xl shadow-2xl border border-[#E2DAC9]">
      <!-- Sticky Header -->
      <div
        class="panlema-modal-header px-4 sm:px-6 py-4 sm:py-5 text-white"
        :class="
          isVip
            ? 'bg-gradient-to-r from-[#B45309] via-[#D97706] to-[#1E3A8A]'
            : 'bg-gradient-to-r from-[#1769F5] via-[#1254CC] to-[#1E3A8A]'
        "
      >
        <div class="flex items-center gap-2.5 sm:gap-3 min-w-0 flex-1">
          <BrandMark size="md" badge class="shrink-0" />
          <div class="min-w-0 flex-1">
            <div class="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-[#F8B800]/25 border border-[#F8B800]/60 text-[#FEF3C7] text-[11px] font-extrabold mb-1 max-w-full truncate">
              <Crown class="w-3.5 h-3.5 text-[#F8B800] shrink-0" />
              <span class="truncate">{{ isVip ? '盘了嘛 VIP 升级版 · 已激活' : '盘了嘛 VIP 激活码解锁' }}</span>
            </div>
            <h2 class="text-base sm:text-2xl font-extrabold tracking-tight truncate">
              {{ isVip ? '盘了嘛 VIP 权益已全部解锁' : '输入 VIP 激活码解锁升级版功能' }}
            </h2>
          </div>
        </div>
        <button
          type="button"
          data-testid="close-rights-modal-btn"
          class="panlema-modal-close-btn bg-white/20 hover:bg-white/30 border border-white/30 text-white"
          aria-label="关闭弹窗"
          title="关闭弹窗"
          @click="emit('close')"
        >
          <X class="w-5 h-5 stroke-[2.4]" />
        </button>
      </div>

      <div class="panlema-modal-body p-4 sm:p-6 space-y-5">
        <!-- Triggered Feature Notice (when blocked on a specific VIP action) -->
        <div
          v-if="!isVip && featureName"
          data-testid="vip-blocked-feature-banner"
          class="rounded-2xl bg-amber-50 border-2 border-amber-300 px-4 py-3 flex items-start gap-3"
        >
          <Lock class="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
          <div class="text-xs sm:text-sm text-amber-950 leading-relaxed">
            您正在使用 VIP 升级版专属功能：
            <strong class="text-amber-900 font-extrabold">「{{ featureName }}」</strong>。
            请输入有效的 VIP 激活码完成解锁，或扫码添加网盘指导老师企业微信领取激活码。
          </div>
        </div>

        <!-- FREE STATE: Activation Code Form + Teacher WeCom QR Card -->
        <div
          v-if="!isVip"
          class="rounded-2xl border-2 border-[#1769F5]/25 bg-[#F8FAFF] p-5 space-y-4"
        >
          <div class="space-y-3">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <label for="vip-activation-input" class="text-sm font-extrabold text-[#1F2437] flex items-center gap-2">
                <KeyRound class="w-4 h-4 text-[#1769F5]" />
                输入 VIP 激活码
              </label>
              <button
                type="button"
                class="text-xs font-extrabold text-[#07C160] hover:text-[#06AE56] inline-flex items-center gap-1 transition"
                @click="showQrLightbox = true"
              >
                <QrCode class="w-3.5 h-3.5" />
                没有激活码？扫码添加网盘指导老师企业微信
              </button>
            </div>

            <form class="flex flex-col sm:flex-row gap-2.5" @submit.prevent="handleActivate">
              <input
                id="vip-activation-input"
                ref="inputRef"
                v-model="codeInput"
                data-testid="vip-code-input"
                type="text"
                autocomplete="off"
                spellcheck="false"
                placeholder="请输入您的盘了嘛 VIP 激活码..."
                class="flex-1 px-4 py-3 rounded-xl border-2 bg-white text-sm font-bold text-[#1F2437] focus:outline-none transition"
                :class="
                  errorMsg
                    ? 'border-rose-400 focus:border-rose-500'
                    : 'border-[#CBD5E1] focus:border-[#1769F5]'
                "
                @input="errorMsg = ''"
              />
              <button
                type="submit"
                data-testid="vip-activate-btn"
                :disabled="submitting"
                class="px-6 py-3 rounded-xl bg-[#1769F5] hover:bg-[#1254CC] disabled:opacity-60 text-white text-sm font-extrabold inline-flex items-center justify-center gap-2 shadow-md shadow-[#1769F5]/25 transition shrink-0"
              >
                <Loader2 v-if="submitting" class="w-4 h-4 animate-spin" />
                <Crown v-else class="w-4 h-4 text-amber-300" />
                {{ submitting ? '正在验证...' : '立即验证并解锁 VIP' }}
              </button>
            </form>

            <div
              v-if="errorMsg"
              data-testid="vip-error-msg"
              class="rounded-xl bg-rose-50 border border-rose-200 px-3.5 py-2.5 text-xs font-bold text-rose-700 flex items-center gap-2"
            >
              <AlertCircle class="w-4 h-4 shrink-0 text-rose-600" />
              <span>{{ errorMsg }}</span>
            </div>
          </div>

          <!-- Compact Refined Teacher WeCom QR Card -->
          <div
            data-testid="teacher-wecom-qr-card"
            class="rounded-2xl bg-white border border-emerald-200/90 p-3.5 sm:p-4 flex flex-col sm:flex-row items-center gap-4 shadow-xs"
          >
            <button
              type="button"
              data-testid="teacher-wecom-qr-zoom-btn"
              class="group flex flex-col items-center gap-1.5 rounded-2xl bg-white border-2 border-emerald-200 p-2 shrink-0 shadow-xs hover:border-emerald-400 transition cursor-zoom-in"
              title="点击放大企业微信二维码"
              @click="showQrLightbox = true"
            >
              <img
                :src="TEACHER_QR_SRC"
                data-testid="teacher-wecom-qr-img"
                alt="网盘指导老师企业微信二维码"
                class="w-24 h-24 object-contain rounded-lg"
              />
              <span class="w-full rounded-lg bg-emerald-50 group-hover:bg-emerald-100 text-emerald-800 text-[10px] font-extrabold py-0.5 flex items-center justify-center gap-0.5 transition">
                <ZoomIn class="w-3 h-3" />
                点击放大扫码
              </span>
            </button>

            <div class="flex-1 min-w-0 space-y-1.5 text-center sm:text-left">
              <div class="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-800 text-[11px] font-extrabold">
                <MessageCircle class="w-3.5 h-3.5 text-[#07C160]" />
                添加网盘指导老师企业微信 · 获取 VIP 激活码
              </div>
              <p class="text-xs sm:text-[13px] font-bold text-[#1F2437] leading-relaxed">
                微信扫码添加网盘指导老师企业微信，备注<span class="text-[#1769F5] font-extrabold">「盘了嘛VIP」</span>领取激活码。
              </p>
              <p class="text-[11px] text-slate-500 leading-relaxed">
                添加后支持免费咨询 / 付费开通 VIP 激活码，并同步获取网盘拉新起号资料与软件使用答疑；点击左侧二维码可放大扫码。
              </p>
            </div>
          </div>

          <p class="text-[11px] text-slate-500 leading-relaxed">
            激活状态安全保存在您本机离线存储中；免费版核心功能（单账号转链、广告清理、盘搜、测活、三端极速发）永久免费使用，无需激活码。
          </p>
        </div>

        <!-- VIP ACTIVATED STATE: Status Summary & Deactivate -->
        <div
          v-else
          data-testid="vip-active-panel"
          class="rounded-2xl border-2 border-[#F8B800] bg-gradient-to-br from-[#FFFBEB] to-white p-5 space-y-3"
        >
          <div class="flex flex-wrap items-center justify-between gap-3">
            <div class="flex items-center gap-2.5">
              <div class="w-10 h-10 rounded-2xl bg-[#F8B800]/20 border border-[#F8B800] flex items-center justify-center">
                <Crown class="w-5 h-5 text-[#C47F00]" />
              </div>
              <div>
                <div class="font-extrabold text-base text-[#1F2437]">👑 盘了嘛 VIP 已激活</div>
                <div class="text-xs text-slate-600 mt-0.5">
                  全部 9 项 VIP 升级版功能已解除限制，随时畅享完整工作台能力
                </div>
              </div>
            </div>
            <span class="px-3 py-1 rounded-full bg-emerald-100 text-emerald-800 text-xs font-extrabold inline-flex items-center gap-1">
              <CheckCircle2 class="w-3.5 h-3.5" />
              已激活生效
            </span>
          </div>

          <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1 text-xs">
            <div class="rounded-xl bg-white border border-[#EFE9DC] px-3.5 py-2.5">
              <span class="text-slate-500">激活时间：</span>
              <span class="font-bold text-[#1F2437]">{{ formattedActivatedAt }}</span>
            </div>
            <div class="rounded-xl bg-white border border-[#EFE9DC] px-3.5 py-2.5">
              <span class="text-slate-500">已绑定激活码：</span>
              <span class="font-mono font-bold text-[#1F2437]">{{ licenseStatus.codeMasked || '***' }}</span>
            </div>
          </div>

          <div class="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-amber-200/70">
            <button
              type="button"
              class="text-xs font-extrabold text-[#07C160] hover:underline inline-flex items-center gap-1"
              @click="showQrLightbox = true"
            >
              <QrCode class="w-3.5 h-3.5" />
              查看网盘指导老师企业微信（专属答疑 / 售后）
            </button>
            <button
              type="button"
              data-testid="vip-deactivate-btn"
              :disabled="deactivating"
              class="px-3.5 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold inline-flex items-center gap-1.5 transition"
              @click="handleDeactivate"
            >
              <LogOut class="w-3.5 h-3.5" />
              {{ deactivating ? '正在恢复...' : '取消本地激活（恢复免费版）' }}
            </button>
          </div>
        </div>

        <!-- 9 VIP Upgrade Features Summary -->
        <div class="space-y-2.5">
          <div class="flex items-center justify-between gap-2">
            <div class="text-xs font-extrabold text-[#1F2437] flex items-center gap-1.5">
              <Sparkles class="w-4 h-4 text-[#C47F00]" />
              盘了嘛 VIP 升级版全部 9 项专属权益
            </div>
            <span class="text-[11px] font-bold text-slate-500">输入激活码一键全开</span>
          </div>
          <div class="grid grid-cols-1 md:grid-cols-2 gap-2.5">
            <div
              v-for="(feat, idx) in vipFeatures"
              :key="feat.id"
              class="rounded-2xl border p-3.5 flex items-start gap-2.5 transition"
              :class="
                isVip
                  ? 'border-emerald-200 bg-emerald-50/40'
                  : 'border-[#E2DAC9] bg-[#FCFBF7]'
              "
            >
              <CheckCircle2
                v-if="isVip"
                class="w-4 h-4 text-emerald-600 shrink-0 mt-0.5"
              />
              <Crown
                v-else
                class="w-4 h-4 text-[#C47F00] shrink-0 mt-0.5"
              />
              <div class="min-w-0">
                <div class="text-xs font-extrabold text-[#1F2437]">
                  {{ idx + 1 }}. {{ feat.title }}
                </div>
                <p class="text-[11px] text-slate-600 mt-0.5 leading-relaxed">{{ feat.desc }}</p>
              </div>
            </div>
          </div>
        </div>

        <!-- Free Edition Forever Guarantee -->
        <div class="rounded-2xl bg-[#EEF4FF]/70 border border-[#BFDBFE] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div class="flex items-start gap-2.5 text-xs text-[#1F2437]">
            <ShieldCheck class="w-4 h-4 text-[#1769F5] shrink-0 mt-0.5" />
            <div>
              <strong>免费版永久可用：</strong>
              绑定第 1 个真实网盘账号、一键转链（含清理广告与基础去水印）、我的网盘管理、双源全网盘搜、链接测活与三端极速发帖全部免费开放。
            </div>
          </div>
          <button
            type="button"
            class="px-4 py-2 rounded-xl bg-[#07C160] hover:bg-[#06AE56] text-white text-xs font-extrabold inline-flex items-center justify-center gap-1.5 shrink-0 transition"
            @click="showQrLightbox = true"
          >
            <QrCode class="w-3.5 h-3.5" />
            扫码添加指导老师
          </button>
        </div>
      </div>

      <!-- Fixed Bottom Close Bar -->
      <div class="panlema-modal-footer px-4 sm:px-6 py-3 border-t border-[#E2DAC9] bg-[#FCFBF7] flex items-center justify-end gap-2">
        <button
          type="button"
          class="min-h-[42px] px-5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 border border-[#DFDBD2] text-slate-700 font-bold text-xs sm:text-sm transition"
          @click="emit('close')"
        >
          关闭
        </button>
      </div>
    </div>

    <!-- Click-to-Zoom WeCom QR Lightbox -->
    <div
      v-if="showQrLightbox"
      data-testid="teacher-wecom-qr-lightbox"
      class="panlema-modal-backdrop fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/75 backdrop-blur-xs"
      @click.self="showQrLightbox = false"
    >
      <div class="panlema-modal-panel bg-white rounded-3xl max-w-sm shadow-2xl border border-[#E2DAC9]">
        <div class="panlema-modal-header px-4 sm:px-5 py-3.5 border-b border-[#EFE9DC] bg-[#FCFBF7]">
          <div class="min-w-0 flex-1">
            <div class="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-800 text-[11px] font-extrabold">
              <MessageCircle class="w-3.5 h-3.5 text-[#07C160] shrink-0" />
              <span class="truncate">网盘指导老师企业微信</span>
            </div>
            <h3 class="text-sm sm:text-base font-extrabold text-[#1F2437] truncate mt-0.5">微信扫一扫 · 获取 VIP 激活码</h3>
          </div>
          <button
            type="button"
            data-testid="close-qr-lightbox-btn"
            class="panlema-modal-close-btn bg-slate-100 hover:bg-slate-200 border border-slate-300/80 text-slate-700"
            aria-label="关闭大图预览"
            title="关闭大图预览"
            @click="showQrLightbox = false"
          >
            <X class="w-5 h-5 stroke-[2.4]" />
          </button>
        </div>

        <div class="panlema-modal-body p-5 text-center space-y-4">
          <div class="mx-auto w-56 h-56 max-w-full rounded-2xl bg-white border-2 border-emerald-200 p-3 shadow-inner flex items-center justify-center">
            <img
              :src="TEACHER_QR_SRC"
              data-testid="teacher-wecom-qr-lightbox-img"
              alt="网盘指导老师企业微信二维码大图"
              class="w-full h-full object-contain"
            />
          </div>

          <p class="text-xs text-slate-600 leading-relaxed">
            打开手机微信扫一扫，添加网盘指导老师企业微信，备注<strong class="text-[#1769F5]">「盘了嘛VIP」</strong>即可领取激活码。
          </p>
        </div>

        <div class="panlema-modal-footer px-5 py-3 border-t border-[#EFE9DC] bg-[#FCFBF7]">
          <button
            type="button"
            class="w-full min-h-[42px] py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-bold text-xs transition"
            @click="showQrLightbox = false"
          >
            关闭大图预览
          </button>
        </div>
      </div>
    </div>
  </div>
</template>
