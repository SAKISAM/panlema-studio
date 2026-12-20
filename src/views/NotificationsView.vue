<script setup lang="ts">
import { onMounted, ref } from 'vue';
import type { NavPageKey, NotificationItem } from '@shared/types';
import { api } from '@/api/client';
import { formatTimeAgo } from '@/constants/drives';
import { useToast } from '@/composables/useToast';
import PageGuideBanner from '@/components/PageGuideBanner.vue';
import { Bell, CheckCheck, AlertTriangle, Tv, Sparkles, ArrowRight } from 'lucide-vue-next';

const emit = defineEmits<{
  (e: 'navigate', page: NavPageKey): void;
  (e: 'updatedUnread', count: number): void;
}>();

const toast = useToast();
const notifications = ref<NotificationItem[]>([]);
const unreadCount = ref(0);

async function loadNotifications() {
  const res = await api.getNotifications();
  notifications.value = res.notifications;
  unreadCount.value = res.unreadCount;
  emit('updatedUnread', res.unreadCount);
}

async function handleReadAndOpen(item: NotificationItem) {
  if (!item.isRead) {
    await api.markNotificationRead(item.id);
    await loadNotifications();
  }
  if (item.linkPage) {
    emit('navigate', item.linkPage);
  }
}

async function handleMarkAllRead() {
  const res = await api.markAllNotificationsRead();
  toast.success(res.message);
  await loadNotifications();
}

onMounted(() => {
  void loadNotifications();
});
</script>

<template>
  <div class="space-y-6 max-w-5xl mx-auto" data-testid="notifications-view">
    <PageGuideBanner
      page-key="notifications"
      purpose="集中接收分享失效告警、智能追更新集通知与系统提醒，点任意一条消息即可直达对应页面处理。"
      :steps="['查看未读红点消息，优先处理分享失效告警', '点击消息右侧「立即前往处理」直接跳转补链或查看新集', '点右上角「全部标为已读」清空未读徽标']"
    />

    <div class="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
      <div>
        <h1 class="text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-tight">消息通知中心（Notifications）</h1>
        <p class="text-sm text-slate-500 mt-1">当前有 {{ unreadCount }} 条未读通知（失效告警、追更提醒、系统公告）。</p>
      </div>
      <button
        type="button"
        class="px-4 py-2.5 rounded-2xl bg-white hover:bg-slate-50 border border-[#DFDBD2] text-slate-700 font-bold text-xs inline-flex items-center gap-1.5"
        @click="handleMarkAllRead"
      >
        <CheckCheck class="w-4 h-4 text-emerald-600" />
        全部标为已读
      </button>
    </div>

    <div class="space-y-3">
      <div
        v-for="item in notifications"
        :key="item.id"
        class="studio-card p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 transition"
        :class="!item.isRead ? 'border-blue-300 bg-blue-50/25' : 'opacity-80'"
      >
        <div class="flex items-start gap-3 min-w-0">
          <div
            class="w-10 h-10 rounded-xl flex items-center justify-center shrink-0"
            :class="item.type === 'alert' ? 'bg-rose-100 text-rose-600' : item.type === 'follow' ? 'bg-indigo-100 text-indigo-600' : 'bg-amber-100 text-amber-700'"
          >
            <AlertTriangle v-if="item.type === 'alert'" class="w-5 h-5" />
            <Tv v-else-if="item.type === 'follow'" class="w-5 h-5" />
            <Sparkles v-else class="w-5 h-5" />
          </div>
          <div class="space-y-1">
            <div class="flex items-center gap-2">
              <span v-if="!item.isRead" class="w-2 h-2 rounded-full bg-rose-500" />
              <h3 class="font-extrabold text-sm text-slate-900">{{ item.title }}</h3>
              <span class="text-[11px] text-slate-400">{{ formatTimeAgo(item.createdAt) }}</span>
            </div>
            <p class="text-xs text-slate-600 leading-relaxed">{{ item.message }}</p>
          </div>
        </div>

        <button
          type="button"
          class="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs inline-flex items-center gap-1 shrink-0"
          @click="handleReadAndOpen(item)"
        >
          立即前往处理
          <ArrowRight class="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  </div>
</template>
