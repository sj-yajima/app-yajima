/**
 * データの形と API（モデル・カスタム操作）の定義。
 * レビュー比較: Comprehend と Bedrock の結果を同一ミューテーションで返す。
 */
import {
  type ClientSchema,
  a,
  defineData,
} from "@aws-amplify/backend";
import { analyze } from "../functions/analyze/resource";

const schema = a.schema({
  SentimentLabel: a.enum([
    "POSITIVE",
    "NEGATIVE",
    "NEUTRAL",
    "MIXED",
  ]),

  /** Comprehend 側のスコアとキーフレーズ（JSON 文字列: [{ text, score }]） */
  ComprehendAnalytics: a.customType({
    sentiment: a.ref("SentimentLabel"),
    positive: a.float(),
    negative: a.float(),
    neutral: a.float(),
    mixed: a.float(),
    keyPhrasesJson: a.string(),
  }),

  /** Bedrock 側の解釈（4 スコアはモデル推定。欠損時は Lambda で主ラベルから疑似値） */
  BedrockAnalytics: a.customType({
    sentiment: a.ref("SentimentLabel"),
    positive: a.float(),
    negative: a.float(),
    neutral: a.float(),
    mixed: a.float(),
    explanation: a.string(),
    rawResponseJson: a.string(),
  }),

  LatencyBreakdown: a.customType({
    languageDetectionMs: a.float(),
    comprehendMs: a.float(),
    bedrockMs: a.float(),
    totalMs: a.float(),
  }),

  /** ミューテーションの戻り値（比較分析のスナップショット） */
  ComparisonResult: a.customType({
    detectedLanguageCode: a.string(),
    detectedLanguageScore: a.float(),
    comprehend: a.ref("ComprehendAnalytics"),
    bedrock: a.ref("BedrockAnalytics"),
    timings: a.ref("LatencyBreakdown"),
  }),

  /** 分析1回分の永続ログ（旧 SentimentLog を置き換え） */
  Analysis: a
    .model({
      inputText: a.string().required(),
      detectedLanguageCode: a.string(),
      detectedLanguageScore: a.float(),
      comprehendSentiment: a.ref("SentimentLabel"),
      comprehendPositive: a.float(),
      comprehendNegative: a.float(),
      comprehendNeutral: a.float(),
      comprehendMixed: a.float(),
      comprehendKeyPhrasesJson: a.string(),
      bedrockSentiment: a.ref("SentimentLabel"),
      bedrockPositive: a.float(),
      bedrockNegative: a.float(),
      bedrockNeutral: a.float(),
      bedrockMixed: a.float(),
      bedrockExplanation: a.string(),
      bedrockRawResponseJson: a.string(),
      languageDetectionMs: a.float(),
      comprehendMs: a.float(),
      bedrockMs: a.float(),
      totalMs: a.float(),
    })
    .authorization((allow) => [allow.owner()]),

  compareReviewAnalysis: a
    .mutation()
    .arguments({
      text: a.string().required(),
    })
    .returns(a.ref("ComparisonResult"))
    .authorization((allow) => [allow.authenticated()])
    .handler(a.handler.function(analyze)),
});

export type Schema = ClientSchema<typeof schema>;

export const data = defineData({
  schema,
  authorizationModes: {
    defaultAuthorizationMode: "userPool",
    apiKeyAuthorizationMode: {
      expiresInDays: 30,
    },
  },
});
