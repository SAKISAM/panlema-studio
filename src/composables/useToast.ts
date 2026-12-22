import { ref } from 'vue';

export interface ToastItem {
  id: number;
  type: 'success' | 'warning' | 'error' | 'info';
  message: string;
}

const toasts = ref<ToastItem[]>([]);
let seed = 1;

export function useToast() {
  function show(message: string, type: ToastItem['type'] = 'success', duration = 3200) {
    const id = seed++;
    toasts.value.push({ id, type, message });
    setTimeout(() => {
      toasts.value = toasts.value.filter((t) => t.id !== id);
    }, duration);
  }

  return {
    toasts,
    success: (msg: string) => show(msg, 'success'),
    warning: (msg: string) => show(msg, 'warning', 4500),
    error: (msg: string) => show(msg, 'error', 4800),
    info: (msg: string) => show(msg, 'info'),
  };
}
