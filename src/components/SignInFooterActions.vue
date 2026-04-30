<script setup lang="ts">
import { useAuthenticator } from "@aws-amplify/ui-vue";

const auth = useAuthenticator();

function onForgotPassword() {
  auth.toForgotPassword?.();
}
</script>

<template>
  <div class="auth-sign-in-footer">
    <button
      type="button"
      class="amplify-button amplify-field-group__control auth-forgot-btn"
      data-fullwidth="false"
      data-size="small"
      data-variation="link"
      @click="onForgotPassword"
    >
      パスワードをお忘れですか？
    </button>
    <p class="auth-slot-footer-hint">
      初めての方は「アカウント作成」タブから登録してください。
    </p>
  </div>
</template>

<style scoped>
.auth-sign-in-footer {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 0.5rem;
  padding: 0 1.75rem 1.25rem;
  box-sizing: border-box;
}

.auth-forgot-btn {
  font-weight: 500 !important;
  text-decoration: underline;
  text-underline-offset: 0.15em;
}

.auth-slot-footer-hint {
  margin: 0;
  font-size: 0.78rem;
  color: #94a3b8;
  text-align: center;
  line-height: 1.45;
}
</style>
