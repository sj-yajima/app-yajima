/**
 * 上のプログラムを **Lambda として AWS に載せるための設定**（名前や待ち時間など）
 */ 
import { defineFunction } from '@aws-amplify/backend';

export const analyze = defineFunction({
  name: "analyze",
  timeoutSeconds: 60,
  environment: {
    /** リージョンの Bedrock で有効なモデル ID（例: Claude Haiku） */
    BEDROCK_MODEL_ID: "anthropic.claude-3-haiku-20240307-v1:0",
  },
});
