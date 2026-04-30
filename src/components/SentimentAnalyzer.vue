<script setup lang="ts">
import { nextTick, onMounted, ref } from "vue";
import type { Schema } from "../../amplify/data/resource";
import { generateClient } from "aws-amplify/data";

const client = generateClient<Schema>();

type LogItem = Schema["Analysis"]["type"];
type ComparisonResult = Schema["ComparisonResult"]["type"];

const inputText = ref("");
const logs = ref<LogItem[]>([]);
const lastResult = ref<ComparisonResult | null>(null);
const errorMessage = ref("");
const loading = ref(false);
const deletingId = ref<string | null>(null);
const resultSectionRef = ref<HTMLElement | null>(null);

const sentimentLabelsJa: Record<string, string> = {
  POSITIVE: "ポジティブ",
  NEGATIVE: "ネガティブ",
  NEUTRAL: "中立",
  MIXED: "混合",
};

function sentimentJa(s: string | null | undefined) {
  if (!s) return "—";
  return sentimentLabelsJa[s] ?? s;
}

/** ログ一覧用: 先頭約40文字（絵文字などは Array.from で1文字単位） */
function logPreview(text: string | null | undefined, maxChars = 40) {
  if (!text) return "—";
  const chars = Array.from(text);
  if (chars.length <= maxChars) return text;
  return chars.slice(0, maxChars).join("") + "…";
}

type KeyPhraseRow = { text: string; score: number };

/** Comprehend のキーフレーズをスコア降順で上位 N 件（表示用） */
function keyPhraseTableRows(
  json: string | null | undefined,
  limit = 10,
): KeyPhraseRow[] {
  if (!json?.trim()) return [];
  try {
    const parsed = JSON.parse(json) as unknown;
    if (!Array.isArray(parsed)) return [];
    const rows: KeyPhraseRow[] = [];
    for (const item of parsed) {
      if (!item || typeof item !== "object" || !("text" in item)) continue;
      const o = item as { text?: string; score?: number };
      const text = typeof o.text === "string" ? o.text : "";
      if (!text) continue;
      const score =
        typeof o.score === "number" && Number.isFinite(o.score) ? o.score : 0;
      rows.push({ text, score });
    }
    return [...rows]
      .sort((a, b) => b.score - a.score)
      .slice(0, limit);
  } catch {
    return [];
  }
}

function isLegacyBedrockScores(log: LogItem): boolean {
  return (
    log.bedrockPositive == null &&
    log.bedrockNegative == null &&
    log.bedrockNeutral == null &&
    log.bedrockMixed == null
  );
}

/** 旧ログ（4 スコアなし）向け — Lambda の pseudoScoresFromLabel と同値 */
function pseudoBedrockFromLabel(
  label: string | null | undefined,
): Pick<
  ComparisonResult["bedrock"],
  "positive" | "negative" | "neutral" | "mixed"
> {
  switch (label) {
    case "POSITIVE":
      return { positive: 0.72, negative: 0.06, neutral: 0.14, mixed: 0.08 };
    case "NEGATIVE":
      return { positive: 0.06, negative: 0.72, neutral: 0.14, mixed: 0.08 };
    case "NEUTRAL":
      return { positive: 0.12, negative: 0.08, neutral: 0.68, mixed: 0.12 };
    case "MIXED":
      return { positive: 0.22, negative: 0.22, neutral: 0.18, mixed: 0.38 };
    default:
      return { positive: 0.25, negative: 0.25, neutral: 0.25, mixed: 0.25 };
  }
}

/** Lambda の sentimentFromBedrockScores と同順（表示・旧ログの整合） */
function bedrockLabelFromScores(scores: {
  positive: number;
  negative: number;
  neutral: number;
  mixed: number;
}): NonNullable<LogItem["bedrockSentiment"]> {
  const ordered: [NonNullable<LogItem["bedrockSentiment"]>, number][] = [
    ["POSITIVE", scores.positive],
    ["NEGATIVE", scores.negative],
    ["NEUTRAL", scores.neutral],
    ["MIXED", scores.mixed],
  ];
  let best: NonNullable<LogItem["bedrockSentiment"]> = "NEUTRAL";
  let bestV = -Infinity;
  for (const [label, v] of ordered) {
    if (v > bestV) {
      bestV = v;
      best = label;
    }
  }
  return best;
}

function logBedrockLabelJa(log: LogItem): string {
  const scores = isLegacyBedrockScores(log)
    ? pseudoBedrockFromLabel(log.bedrockSentiment)
    : {
        positive: log.bedrockPositive ?? 0,
        negative: log.bedrockNegative ?? 0,
        neutral: log.bedrockNeutral ?? 0,
        mixed: log.bedrockMixed ?? 0,
      };
  return sentimentJa(bedrockLabelFromScores(scores));
}

function subscribeLogs() {
  client.models.Analysis.observeQuery().subscribe({
    next: ({ items }) => {
      logs.value = [...items].sort((a, b) => {
        const ta = a.createdAt ? new Date(a.createdAt).getTime() : 0;
        const tb = b.createdAt ? new Date(b.createdAt).getTime() : 0;
        return tb - ta;
      });
    },
  });
}

onMounted(() => {
  subscribeLogs();
});

function logToComparison(log: LogItem): ComparisonResult | null {
  if (
    log.comprehendSentiment == null ||
    log.bedrockSentiment == null
  ) {
    return null;
  }
  const bedrockScores = isLegacyBedrockScores(log)
    ? pseudoBedrockFromLabel(log.bedrockSentiment)
    : {
        positive: log.bedrockPositive ?? 0,
        negative: log.bedrockNegative ?? 0,
        neutral: log.bedrockNeutral ?? 0,
        mixed: log.bedrockMixed ?? 0,
      };

  return {
    detectedLanguageCode: log.detectedLanguageCode ?? "",
    detectedLanguageScore: log.detectedLanguageScore ?? 0,
    comprehend: {
      sentiment: log.comprehendSentiment,
      positive: log.comprehendPositive ?? 0,
      negative: log.comprehendNegative ?? 0,
      neutral: log.comprehendNeutral ?? 0,
      mixed: log.comprehendMixed ?? 0,
      keyPhrasesJson: log.comprehendKeyPhrasesJson ?? "[]",
    },
    bedrock: {
      sentiment: bedrockLabelFromScores(bedrockScores),
      ...bedrockScores,
      explanation: log.bedrockExplanation ?? "",
      rawResponseJson: log.bedrockRawResponseJson ?? "{}",
    },
    timings: {
      languageDetectionMs: log.languageDetectionMs ?? 0,
      comprehendMs: log.comprehendMs ?? 0,
      bedrockMs: log.bedrockMs ?? 0,
      totalMs: log.totalMs ?? 0,
    },
  };
}

function showLogResult(log: LogItem) {
  errorMessage.value = "";
  const mapped = logToComparison(log);
  if (!mapped) {
    errorMessage.value = "このログには比較結果が揃っていません。";
    return;
  }
  lastResult.value = mapped;
  if (log.inputText) {
    inputText.value = log.inputText;
  }
  void nextTick(() => {
    resultSectionRef.value?.scrollIntoView({
      behavior: "smooth",
      block: "start",
    });
  });
}

function onLogKeydown(log: LogItem, e: KeyboardEvent) {
  if (e.key === "Enter" || e.key === " ") {
    e.preventDefault();
    showLogResult(log);
  }
}

async function deleteLog(log: LogItem, e: MouseEvent) {
  e.stopPropagation();
  if (!log.id || deletingId.value) return;
  deletingId.value = log.id;
  errorMessage.value = "";
  try {
    const { errors } = await client.models.Analysis.delete({ id: log.id });
    if (errors?.length) {
      errorMessage.value = errors.map((x) => x.message).join(" ");
    }
  } finally {
    deletingId.value = null;
  }
}

async function analyze() {
  errorMessage.value = "";
  lastResult.value = null;
  const text = inputText.value.trim();
  if (!text) {
    errorMessage.value = "テキストを入力してください。";
    return;
  }
  loading.value = true;
  try {
    const { data, errors } = await client.mutations.compareReviewAnalysis({
      text,
    });
    if (errors?.length) {
      errorMessage.value = errors.map((e) => e.message).join(" ");
      return;
    }
    if (!data) {
      errorMessage.value = "結果を取得できませんでした。";
      return;
    }
    lastResult.value = data;

    const createRes = await client.models.Analysis.create({
      inputText: text,
      detectedLanguageCode: data.detectedLanguageCode,
      detectedLanguageScore: data.detectedLanguageScore,
      comprehendSentiment: data.comprehend.sentiment,
      comprehendPositive: data.comprehend.positive,
      comprehendNegative: data.comprehend.negative,
      comprehendNeutral: data.comprehend.neutral,
      comprehendMixed: data.comprehend.mixed,
      comprehendKeyPhrasesJson: data.comprehend.keyPhrasesJson,
      bedrockSentiment: data.bedrock.sentiment,
      bedrockPositive: data.bedrock.positive,
      bedrockNegative: data.bedrock.negative,
      bedrockNeutral: data.bedrock.neutral,
      bedrockMixed: data.bedrock.mixed,
      bedrockExplanation: data.bedrock.explanation,
      bedrockRawResponseJson: data.bedrock.rawResponseJson,
      languageDetectionMs: data.timings.languageDetectionMs,
      comprehendMs: data.timings.comprehendMs,
      bedrockMs: data.timings.bedrockMs,
      totalMs: data.timings.totalMs,
    });
    if (createRes.errors?.length) {
      errorMessage.value =
        "分析はできましたがログの保存に失敗しました: " +
        createRes.errors.map((e) => e.message).join(" ");
    }
  } catch (e) {
    errorMessage.value =
      e instanceof Error ? e.message : "予期しないエラーが発生しました。";
  } finally {
    loading.value = false;
  }
}
</script>

<template>
  <div class="sentiment-app">
    <h1>レビュー比較分析</h1>
    <p class="hint">
      文章を入力すると、Amazon Comprehend と Bedrock の結果を比較します（検出言語はサーバー側で判定）。
      ログはログイン中のアカウントごとに保存され、別アカウントでは表示されません（データは消えず、元のアカウントに戻すと再表示されます）。
    </p>

    <div class="field">
      <div class="field-head">
        <label for="review-textarea" class="field-label">テキスト</label>
        <button
          type="button"
          class="btn-clear"
          :disabled="loading || !inputText"
          @click="inputText = ''"
        >
          クリア
        </button>
      </div>
      <textarea
        id="review-textarea"
        v-model="inputText"
        class="textarea"
        rows="5"
        placeholder="分析したい文章を入力..."
        :disabled="loading"
      />
    </div>

    <button type="button" :disabled="loading" @click="analyze">
      {{ loading ? "分析中..." : "分析する" }}
    </button>

    <p v-if="errorMessage" class="error" role="alert">{{ errorMessage }}</p>

    <section
      v-if="lastResult"
      ref="resultSectionRef"
      class="card result"
      tabindex="-1"
    >
      <h2>今回の結果</h2>
      <p class="lang-line">
        <strong>検出言語:</strong>
        {{ lastResult.detectedLanguageCode || "—" }}
        <span v-if="lastResult.detectedLanguageScore != null" class="sub">
          （信頼度 {{ lastResult.detectedLanguageScore.toFixed(3) }}）
        </span>
      </p>

      <div class="compare-grid">
        <div class="compare-card">
          <h3>Comprehend</h3>
          <p>
            <strong>感情:</strong>
            {{ sentimentJa(lastResult.comprehend.sentiment) }}
            ({{ lastResult.comprehend.sentiment }})
          </p>
          <ul class="scores">
            <li>ポジティブ: {{ (lastResult.comprehend.positive ?? 0).toFixed(3) }}</li>
            <li>ネガティブ: {{ (lastResult.comprehend.negative ?? 0).toFixed(3) }}</li>
            <li>中立: {{ (lastResult.comprehend.neutral ?? 0).toFixed(3) }}</li>
            <li>混合: {{ (lastResult.comprehend.mixed ?? 0).toFixed(3) }}</li>
          </ul>
          <div
            v-if="keyPhraseTableRows(lastResult.comprehend.keyPhrasesJson).length"
            class="kp-wrap"
          >
            <p class="kp-title">
              <strong>キーフレーズ（スコア上位10件）</strong>
            </p>
            <table class="kp-table">
              <thead>
                <tr>
                  <th scope="col">キーフレーズ</th>
                  <th scope="col">スコア</th>
                </tr>
              </thead>
              <tbody>
                <tr
                  v-for="(row, i) in keyPhraseTableRows(
                    lastResult.comprehend.keyPhrasesJson,
                  )"
                  :key="i"
                >
                  <td class="kp-cell-text">{{ row.text }}</td>
                  <td class="kp-cell-score">{{ row.score.toFixed(3) }}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>

        <div class="compare-card">
          <h3>Bedrock</h3>
          <p>
            <strong>感情:</strong>
            {{ sentimentJa(lastResult.bedrock.sentiment) }}
            ({{ lastResult.bedrock.sentiment }})
          </p>
          <ul class="scores">
            <li>ポジティブ: {{ (lastResult.bedrock.positive ?? 0).toFixed(3) }}</li>
            <li>ネガティブ: {{ (lastResult.bedrock.negative ?? 0).toFixed(3) }}</li>
            <li>中立: {{ (lastResult.bedrock.neutral ?? 0).toFixed(3) }}</li>
            <li>混合: {{ (lastResult.bedrock.mixed ?? 0).toFixed(3) }}</li>
          </ul>
          <p class="explain">{{ lastResult.bedrock.explanation }}</p>
        </div>
      </div>

      <p class="timings">
        レイテンシ（ms）: 言語検出 {{ lastResult.timings.languageDetectionMs?.toFixed(0) ?? "0" }}
        / Comprehend {{ lastResult.timings.comprehendMs?.toFixed(0) ?? "0" }}
        / Bedrock {{ lastResult.timings.bedrockMs?.toFixed(0) ?? "0" }}
        / 合計 {{ lastResult.timings.totalMs?.toFixed(0) ?? "0" }}
      </p>
    </section>

    <section class="history" aria-label="保存したログ">
      <h2>保存したログ</h2>
      <p class="history-hint">
        左側をクリックすると保存時の結果を上に再表示します。削除は右のボタンで1件ずつ（自動では消えません）。
      </p>
      <ul v-if="logs.length" class="log-list">
        <li v-for="log in logs" :key="log.id" class="log-item">
          <div
            class="log-main"
            role="button"
            tabindex="0"
            @click="showLogResult(log)"
            @keydown="onLogKeydown(log, $event)"
          >
            <span class="log-preview" :title="log.inputText ?? ''">{{
              logPreview(log.inputText)
            }}</span>
            <span class="log-labels">
              <span class="pill c">C: {{ sentimentJa(log.comprehendSentiment) }}</span>
              <span class="pill b">B: {{ logBedrockLabelJa(log) }}</span>
            </span>
          </div>
          <button
            type="button"
            class="log-delete"
            :disabled="deletingId === log.id"
            aria-label="このログを削除"
            @click="deleteLog(log, $event)"
          >
            {{ deletingId === log.id ? "…" : "削除" }}
          </button>
        </li>
      </ul>
      <p v-else class="empty">まだログがありません。</p>
    </section>
  </div>
</template>

<style scoped>
.sentiment-app {
  max-width: 42rem;
  width: 100%;
  display: flex;
  flex-direction: column;
  gap: 1rem;
}

h1 {
  font-size: 1.5rem;
  margin: 0;
}

h2 {
  font-size: 1.1rem;
  margin: 0 0 0.5rem;
}

h3 {
  font-size: 1rem;
  margin: 0 0 0.5rem;
  color: #3d2b66;
}

.hint {
  margin: 0;
  font-size: 0.9rem;
  color: #444;
  line-height: 1.5;
}

.field {
  display: flex;
  flex-direction: column;
  gap: 0.35rem;
  font-size: 0.9rem;
}

.field-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
}

.field-label {
  font-size: 0.9rem;
}

.btn-clear {
  font: inherit;
  font-size: 0.85rem;
  padding: 0.25rem 0.6rem;
  border-radius: 8px;
  border: 1px solid #ccc;
  background: #fff;
  color: #333;
  cursor: pointer;
}

.btn-clear:hover:not(:disabled) {
  background: #f5f5f5;
}

.btn-clear:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.textarea {
  font: inherit;
  padding: 0.5rem 0.65rem;
  border-radius: 8px;
  border: 1px solid #ccc;
  width: 100%;
  box-sizing: border-box;
  resize: vertical;
  min-height: 6rem;
}

.error {
  margin: 0;
  color: #b00020;
  font-size: 0.9rem;
}

.card {
  padding: 1rem;
  border-radius: 8px;
  border: 1px solid #ddd;
  background: #fafafa;
}

.lang-line {
  margin: 0 0 0.75rem;
  font-size: 0.9rem;
}

.lang-line .sub {
  color: #666;
  font-weight: normal;
}

.compare-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 0.75rem;
}

@media (max-width: 640px) {
  .compare-grid {
    grid-template-columns: 1fr;
  }
}

.compare-card {
  padding: 0.75rem;
  border-radius: 8px;
  border: 1px solid #e8e8e8;
  background: #fff;
}

.scores {
  margin: 0;
  padding-left: 1.25rem;
  font-size: 0.9rem;
  list-style: disc;
}

.scores li {
  background: transparent;
  padding: 0;
}

.kp-wrap {
  margin-top: 0.5rem;
}

.kp-title {
  margin: 0 0 0.35rem;
  font-size: 0.85rem;
}

.kp-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 0.85rem;
  color: #333;
}

.kp-table th,
.kp-table td {
  border: 1px solid #e0e0e0;
  padding: 0.35rem 0.5rem;
  text-align: left;
  vertical-align: top;
}

.kp-table th {
  background: #f5f5f5;
  font-weight: 600;
}

.kp-table th:last-child,
.kp-cell-score {
  text-align: right;
  white-space: nowrap;
  width: 4.5rem;
}

.kp-cell-text {
  word-break: break-word;
}

.explain {
  margin: 0;
  font-size: 0.9rem;
  line-height: 1.5;
  white-space: pre-wrap;
}

.timings {
  margin: 0.75rem 0 0;
  font-size: 0.8rem;
  color: #555;
}

.history {
  margin-top: 0.5rem;
}

.history-hint {
  margin: 0 0 0.5rem;
  font-size: 0.8rem;
  color: #666;
}

.log-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
  border: none;
  background: transparent;
}

.log-item {
  display: flex;
  flex-direction: row;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
  padding: 0.5rem 0.5rem 0.5rem 0.65rem;
  border-radius: 8px;
  border: 1px solid #e0e0e0;
  background: #fff;
  transition:
    background-color 0.15s,
    border-color 0.15s;
}

.log-item:has(.log-main:hover) {
  background: #f7f4fc;
  border-color: rgba(117, 81, 194, 0.35);
}

.log-main {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: row;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
  padding: 0.15rem 0.25rem;
  cursor: pointer;
  border-radius: 6px;
}

.log-main:focus-visible {
  outline: 2px solid rgb(117, 81, 194);
  outline-offset: 2px;
}

.log-delete {
  flex-shrink: 0;
  font: inherit;
  font-size: 0.8rem;
  padding: 0.35rem 0.55rem;
  border-radius: 8px;
  border: 1px solid #c62828;
  background: #fff;
  color: #b00020;
  cursor: pointer;
}

.log-delete:hover:not(:disabled) {
  background: #ffebee;
}

.log-delete:disabled {
  opacity: 0.6;
  cursor: wait;
}

.log-preview {
  flex: 1;
  min-width: 0;
  font-size: 0.9rem;
  color: #222;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.log-labels {
  display: flex;
  flex-wrap: wrap;
  gap: 0.35rem;
  flex-shrink: 0;
}

.pill {
  font-size: 0.75rem;
  font-weight: 600;
  padding: 0.2rem 0.45rem;
  border-radius: 6px;
}

.pill.c {
  color: #1a5276;
  background: rgba(26, 82, 118, 0.12);
}

.pill.b {
  color: #6c3483;
  background: rgba(108, 52, 131, 0.12);
}

.empty {
  margin: 0;
  font-size: 0.9rem;
  color: #666;
}
</style>
