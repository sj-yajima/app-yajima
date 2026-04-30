import "./assets/main.css";
import { createApp } from "vue";
import { I18n } from "aws-amplify/utils";
import { translations } from "@aws-amplify/ui-vue";
import App from "./App.vue";
import { Amplify } from "aws-amplify";
import outputs from "../amplify_outputs.json";

Amplify.configure(outputs);

I18n.putVocabularies(translations);
I18n.setLanguage("ja");
I18n.putVocabulariesForLanguage("ja", {
  "Create Account": "アカウント作成",
  "Create account": "アカウント作成",
});

createApp(App).mount("#app");
