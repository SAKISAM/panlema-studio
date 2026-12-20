import { ref } from 'vue';

export interface ToastItem {
  id: number;
  type: 'success' | 'error' | 'info';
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
    error: (msg: string) => show(msg, 'error', 4200),
    info: (msg: string) => show(msg, 'info'),
  };
}
