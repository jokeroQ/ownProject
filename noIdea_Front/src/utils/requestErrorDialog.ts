import { defineComponent, h, ref } from 'vue';
import { ElMessageBox } from 'element-plus';

const messages = ref<string[]>([]);
let opened = false;
const summary = defineComponent({
  name: 'RequestErrorSummary',
  setup: () => () =>
    h(
      'div',
      { class: 'app-request-errors', role: 'alert', 'aria-live': 'polite' },
      messages.value.map((message) => h('p', { key: message }, message)),
    ),
});

export function reportRequestError(message: string) {
  if (opened) {
    if (!messages.value.includes(message)) messages.value.push(message);
    return;
  }
  messages.value = [message];
  opened = true;
  void ElMessageBox.alert(h(summary), '请求失败', {
    type: 'error',
    confirmButtonText: '知道了',
    closeOnClickModal: false,
    closeOnPressEscape: true,
  })
    .catch(() => {})
    .finally(() => {
      opened = false;
      messages.value = [];
    });
}

const expiredNoticeKey = 'app-session-expired-notice';
export function rememberExpiredSession() {
  sessionStorage.setItem(expiredNoticeKey, '1');
}
export function restoreExpiredSessionNotice() {
  if (!sessionStorage.getItem(expiredNoticeKey)) return;
  sessionStorage.removeItem(expiredNoticeKey);
  // Wait until the app and its shared overlay styles have mounted after the redirect.
  window.setTimeout(() => reportRequestError('登录已失效，请重新登录。'), 0);
}
