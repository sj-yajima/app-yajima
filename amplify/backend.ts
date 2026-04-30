/**
 認証・データ・関数を **ひとまとめに登録**する場所。
 ここに **「Lambda が Comprehend / Bedrock を使っていい」権限**を足す
 */
import { defineBackend } from "@aws-amplify/backend";
import { Stack } from "aws-cdk-lib";
import * as iam from "aws-cdk-lib/aws-iam";
import { auth } from "./auth/resource";
import { data } from "./data/resource";
import { analyze } from "./functions/analyze/resource";

const backend = defineBackend({
  auth,
  data,
  analyze,
});

backend.analyze.resources.lambda.addToRolePolicy(
  new iam.PolicyStatement({
    effect: iam.Effect.ALLOW,
    actions: [
      "comprehend:DetectSentiment",
      "comprehend:DetectKeyPhrases",
      "comprehend:DetectDominantLanguage",
    ],
    resources: ["*"],
  }),
);

const analyzeStack = Stack.of(backend.analyze.resources.lambda);
backend.analyze.resources.lambda.addToRolePolicy(
  new iam.PolicyStatement({
    effect: iam.Effect.ALLOW,
    actions: ["bedrock:InvokeModel"],
    resources: [
      `arn:aws:bedrock:${analyzeStack.region}::foundation-model/*`,
    ],
  }),
);
