<script setup lang="ts">
import { Authenticator } from "@aws-amplify/ui-vue";
import "@aws-amplify/ui-vue/styles.css";
import "./assets/auth.css";
import SentimentAnalyzer from "./components/SentimentAnalyzer.vue";
import SignInFooterActions from "./components/SignInFooterActions.vue";

const formFields = {
  signIn: {
    username: {
      label: "メールアドレス",
      placeholder: "example@company.com",
    },
    password: {
      label: "パスワード",
      placeholder: "パスワードを入力",
    },
  },
  signUp: {
    email: {
      label: "メールアドレス",
      placeholder: "example@company.com",
    },
    password: {
      label: "パスワード",
      placeholder: "8文字以上・英大文字・小文字・数字・記号",
    },
    confirm_password: {
      label: "パスワード（確認）",
      placeholder: "もう一度入力",
    },
  },
};
</script>

<template>
  <main class="app-root">
    <div class="auth-page">
      <authenticator :form-fields="formFields">
        <template #header>
          <div class="auth-brand">
            <p class="auth-brand-title">レビュー分析</p>
            <p class="auth-brand-sub">
              サインインしてテキストの感情分析と履歴を利用できます
            </p>
          </div>
        </template>

        <template #sign-in-footer>
          <SignInFooterActions />
        </template>

        <template v-slot="{ signOut }">
          <div class="app-shell">
            <SentimentAnalyzer />
            <button type="button" class="sign-out" @click="signOut">
              ログアウト
            </button>
          </div>
        </template>
      </authenticator>
    </div>
  </main>
</template>

<style scoped>
.app-root {
  flex: 1;
  display: flex;
  flex-direction: column;
  min-height: 0;
  width: 100%;
}

.app-shell {
  flex: 1;
  display: flex;
  flex-direction: column;
  width: 100%;
  max-width: 42rem;
  margin: 0 auto;
  padding: 0 1rem 2rem;
  box-sizing: border-box;
}

.sign-out {
  flex-shrink: 0;
  margin: 0.75rem 0 1rem;
  align-self: flex-start;
}
</style>
