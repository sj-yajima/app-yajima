import {
  ComprehendClient,
  DetectDominantLanguageCommand,
  DetectKeyPhrasesCommand,
  DetectSentimentCommand,
  type LanguageCode,
  type SentimentScore,
} from "@aws-sdk/client-comprehend";
import {
  BedrockRuntimeClient,
  InvokeModelCommand,
} from "@aws-sdk/client-bedrock-runtime";
import type { Schema } from "../../data/resource";

const comprehend = new ComprehendClient({});
const bedrock = new BedrockRuntimeClient({});

/** Comprehend DetectSentiment / DetectKeyPhrases で使える言語コード（小文字で比較） */
const COMPREHEND_LANG = new Set([
  "ar",
  "de",
  "en",
  "es",
  "fr",
  "hi",
  "it",
  "ja",
  "ko",
  "pt",
  "zh",
  "zh-tw",
]);

type SentimentLabel = "POSITIVE" | "NEGATIVE" | "NEUTRAL" | "MIXED";

function mapScores(score: SentimentScore | undefined) {
  return {
    positive: score?.Positive ?? 0,
    negative: score?.Negative ?? 0,
    neutral: score?.Neutral ?? 0,
    mixed: score?.Mixed ?? 0,
  };
}

function normalizeLang(code: string | undefined): string {
  const c = (code ?? "").trim().toLowerCase();
  if (!c || c === "und" || c === "unknown") return "en";
  return c;
}

/**
 * 検出言語が Comprehend 未対応のときは en にフォールバック（呼び出し側で再試行）。
 */
function pickComprehendLanguageCode(detected: string | undefined): LanguageCode {
  const n = normalizeLang(detected);
  if (n === "zh-tw") {
    return "zh-TW" as LanguageCode;
  }
  if (COMPREHEND_LANG.has(n)) {
    return n as LanguageCode;
  }
  return "en";
}

function parseSentimentLabel(s: unknown): SentimentLabel {
  if (typeof s !== "string") return "NEUTRAL";
  const u = s.trim().toUpperCase();
  if (u === "POSITIVE" || u === "NEGATIVE" || u === "NEUTRAL" || u === "MIXED") {
    return u;
  }
  return "NEUTRAL";
}

function toNum(v: unknown): number {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string") {
    const n = parseFloat(v);
    return Number.isFinite(n) ? n : 0;
  }
  return 0;
}

/** 主ラベルから Comprehend 風の疑似 4 スコア（合計 1） */
function pseudoScoresFromLabel(label: SentimentLabel): {
  positive: number;
  negative: number;
  neutral: number;
  mixed: number;
} {
  switch (label) {
    case "POSITIVE":
      return { positive: 0.72, negative: 0.06, neutral: 0.14, mixed: 0.08 };
    case "NEGATIVE":
      return { positive: 0.06, negative: 0.72, neutral: 0.14, mixed: 0.08 };
    case "NEUTRAL":
      return { positive: 0.12, negative: 0.08, neutral: 0.68, mixed: 0.12 };
    case "MIXED":
      return { positive: 0.22, negative: 0.22, neutral: 0.18, mixed: 0.38 };
  }
}

/** 正規化後の 4 スコアから最大のクラスをラベルにする（同点は POSITIVE→NEGATIVE→NEUTRAL→MIXED の先勝ち） */
function sentimentFromBedrockScores(scores: {
  positive: number;
  negative: number;
  neutral: number;
  mixed: number;
}): SentimentLabel {
  const ordered: [SentimentLabel, number][] = [
    ["POSITIVE", scores.positive],
    ["NEGATIVE", scores.negative],
    ["NEUTRAL", scores.neutral],
    ["MIXED", scores.mixed],
  ];
  let best: SentimentLabel = "NEUTRAL";
  let bestV = -Infinity;
  for (const [label, v] of ordered) {
    if (v > bestV) {
      bestV = v;
      best = label;
    }
  }
  return best;
}

function normalizeBedrockScores(
  parsed: Record<string, unknown>,
  draftLabel: SentimentLabel,
): {
  positive: number;
  negative: number;
  neutral: number;
  mixed: number;
} {
  const raw = {
    positive: toNum(parsed.positive),
    negative: toNum(parsed.negative),
    neutral: toNum(parsed.neutral),
    mixed: toNum(parsed.mixed),
  };
  const sum = raw.positive + raw.negative + raw.neutral + raw.mixed;
  if (sum < 1e-9) {
    return pseudoScoresFromLabel(draftLabel);
  }
  return {
    positive: raw.positive / sum,
    negative: raw.negative / sum,
    neutral: raw.neutral / sum,
    mixed: raw.mixed / sum,
  };
}

/** Claude のテキストから JSON オブジェクトを取り出す（``` で囲まれていても可） */
function parseJsonFromModelText(text: string): Record<string, unknown> {
  const trimmed = text.trim();
  const fenced = /^```(?:json)?\s*([\s\S]*?)```$/m.exec(trimmed);
  const inner = fenced ? fenced[1].trim() : trimmed;
  const parsed = JSON.parse(inner) as unknown;
  if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
    return parsed as Record<string, unknown>;
  }
  throw new Error("モデル応答が JSON オブジェクトではありません。");
}

async function runComprehend(
  text: string,
  languageCode: LanguageCode,
): Promise<{
  sentiment: SentimentLabel;
  positive: number;
  negative: number;
  neutral: number;
  mixed: number;
  keyPhrasesJson: string;
}> {
  let lang = languageCode;
  const run = async () => {
    const [sentOut, kpOut] = await Promise.all([
      comprehend.send(
        new DetectSentimentCommand({
          Text: text,
          LanguageCode: lang,
        }),
      ),
      comprehend.send(
        new DetectKeyPhrasesCommand({
          Text: text,
          LanguageCode: lang,
        }),
      ),
    ]);

    if (!sentOut.Sentiment) {
      throw new Error("Comprehend で感情ラベルを取得できませんでした。");
    }

    const scores = mapScores(sentOut.SentimentScore);
    const phrases = (kpOut.KeyPhrases ?? [])
      .filter((k) => k.Text)
      .map((k) => ({
        text: k.Text as string,
        score: k.Score ?? 0,
      }));

    return {
      sentiment: sentOut.Sentiment as SentimentLabel,
      positive: scores.positive,
      negative: scores.negative,
      neutral: scores.neutral,
      mixed: scores.mixed,
      keyPhrasesJson: JSON.stringify(phrases),
    };
  };

  try {
    return await run();
  } catch (e: unknown) {
    const name =
      e && typeof e === "object" && "name" in e
        ? String((e as { name: string }).name)
        : "";
    if (name === "UnsupportedLanguageException" && lang !== "en") {
      lang = "en";
      return await run();
    }
    throw e;
  }
}

async function runBedrock(text: string, detectedLanguageCode: string) {
  const modelId =
    process.env.BEDROCK_MODEL_ID ?? "anthropic.claude-3-haiku-20240307-v1:0";

  const userContent = [
    "次のテキストの感情を分析し、次のキーを持つ JSON のみを返してください（前後に説明文やマークダウンを付けないこと）。",
    "- positive, negative, neutral, mixed: それぞれ 0〜1 の数値で、テキストがその感情にどれだけ当てはまるかの強さ（4 つを足すとおおよそ 1 になるよう調整）",
    "- sentiment: positive, negative, neutral, mixed のうち数値が最大のラベルと必ず一致させること（同点なら POSITIVE，NEGATIVEのいずれかを優先）",
    "- explanation: 判定理由を日本語で簡潔に",
    "",
    "例: {\"sentiment\":\"POSITIVE\",\"positive\":0.542,\"negative\":0.001,\"neutral\":0.001,\"mixed\":0.457,\"explanation\":\"...\"}",
    "",
    `検出言語コード（参考）: ${detectedLanguageCode}`,
    "",
    "テキスト:",
    text,
  ].join("\n");

  const body = {
    anthropic_version: "bedrock-2023-05-31",
    max_tokens: 1024,
    messages: [
      {
        role: "user",
        content: userContent,
      },
    ],
  };

  const out = await bedrock.send(
    new InvokeModelCommand({
      modelId,
      contentType: "application/json",
      accept: "application/json",
      body: JSON.stringify(body),
    }),
  );

  const rawBytes = out.body;
  if (!rawBytes) {
    throw new Error("Bedrock から本文が返りませんでした。");
  }

  const rawJson = JSON.parse(new TextDecoder().decode(rawBytes)) as {
    content?: { type?: string; text?: string }[];
  };
  const piece = rawJson.content?.find((c) => c.text)?.text;
  if (!piece) {
    throw new Error("Bedrock 応答にテキストがありません。");
  }

  const parsed = parseJsonFromModelText(piece);
  const draftLabel = parseSentimentLabel(parsed.sentiment);
  const scores = normalizeBedrockScores(parsed, draftLabel);
  const sentiment = sentimentFromBedrockScores(scores);
  const explanation =
    typeof parsed.explanation === "string"
      ? parsed.explanation
      : "（説明なし）";

  return {
    sentiment,
    positive: scores.positive,
    negative: scores.negative,
    neutral: scores.neutral,
    mixed: scores.mixed,
    explanation,
    rawResponseJson: JSON.stringify({
      modelId,
      response: rawJson,
      parsed,
    }),
  };
}

export const handler: Schema["compareReviewAnalysis"]["functionHandler"] =
  async (event) => {
    const text = event.arguments.text?.trim() ?? "";
    if (text.length < 1) {
      throw new Error("テキストを1文字以上入力してください。");
    }

    const t0 = Date.now();

    let languageDetectionMs = 0;
    let detectedLanguageCode = "und";
    let detectedLanguageScore = 0;

    const tLang0 = Date.now();
    const dom = await comprehend.send(
      new DetectDominantLanguageCommand({ Text: text }),
    );
    languageDetectionMs = Date.now() - tLang0;

    const primary = dom.Languages?.[0];
    if (primary?.LanguageCode) {
      detectedLanguageCode = primary.LanguageCode;
      detectedLanguageScore = primary.Score ?? 0;
    }

    const comprehendLang = pickComprehendLanguageCode(detectedLanguageCode);

    let comprehendMs = 0;
    let bedrockMs = 0;

    const [comprehendBlock, bedrockBlock] = await Promise.all([
      (async () => {
        const tc0 = Date.now();
        const c = await runComprehend(text, comprehendLang);
        comprehendMs = Date.now() - tc0;
        return {
          sentiment: c.sentiment,
          positive: c.positive,
          negative: c.negative,
          neutral: c.neutral,
          mixed: c.mixed,
          keyPhrasesJson: c.keyPhrasesJson,
        };
      })(),
      (async () => {
        const tb0 = Date.now();
        const b = await runBedrock(text, detectedLanguageCode);
        bedrockMs = Date.now() - tb0;
        return {
          sentiment: b.sentiment,
          positive: b.positive,
          negative: b.negative,
          neutral: b.neutral,
          mixed: b.mixed,
          explanation: b.explanation,
          rawResponseJson: b.rawResponseJson,
        };
      })(),
    ]);

    const totalMs = Date.now() - t0;

    return {
      detectedLanguageCode,
      detectedLanguageScore,
      comprehend: comprehendBlock,
      bedrock: bedrockBlock,
      timings: {
        languageDetectionMs,
        comprehendMs,
        bedrockMs,
        totalMs,
      },
    };
  };
