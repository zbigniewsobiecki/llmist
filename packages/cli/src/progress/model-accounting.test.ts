import { ModelRegistry } from "llmist";
import { describe, expect, test } from "vitest";
import { CallStatsTracker } from "./call-stats-tracker.js";
import { NestedOperationTracker } from "./nested-operation-tracker.js";

const fineTunedId = "openai:ft:gpt-4o-2024-08-06:my-org:custom:abc123";
const usage = { inputTokens: 1000, outputTokens: 500, totalTokens: 1500 };

function createRegistry(): ModelRegistry {
  const registry = new ModelRegistry();
  const common = {
    provider: "openai",
    contextWindow: 128_000,
    maxOutputTokens: 16_384,
    knowledgeCutoff: "2024-08",
    features: { streaming: true, functionCalling: true, vision: true },
  };
  registry.registerModels([
    {
      ...common,
      modelId: "ft:gpt-4o-2024-08-06:my-org:custom:abc123",
      displayName: "Offline fine-tuned model",
      pricing: { input: 7.5, output: 30 },
    },
    {
      ...common,
      modelId: "gpt-4",
      displayName: "Offline ordinary model",
      pricing: { input: 30, output: 60 },
    },
    {
      ...common,
      provider: "gemini",
      modelId: "gemini-2.5-flash",
      displayName: "Offline Gemini model",
      pricing: { input: 0.15, output: 0.6 },
    },
  ]);
  return registry;
}

describe("registered model accounting", () => {
  test("the real registry prices the full qualified fine-tuned ID", () => {
    expect(createRegistry().estimateCost(fineTunedId, 1000, 500)?.totalCost).toBeCloseTo(0.0225, 8);
  });

  test("the real registry resolves the registered context window", () => {
    expect(createRegistry().getModelLimits(fineTunedId)?.contextWindow).toBe(128_000);
  });

  test("calculates qualified Gemini nested cost when no cost is provided", () => {
    const tracker = new NestedOperationTracker(createRegistry());
    tracker.addNestedAgent("nested", "parent", 1, "gemini:gemini-2.5-flash", 1, {
      inputTokens: 10_000,
    });
    tracker.updateNestedAgent("nested", { inputTokens: 10_000, outputTokens: 500 });

    expect(tracker.getNestedAgent("nested")?.cost).toBeCloseTo(0.0018, 8);
  });

  describe.each([
    { model: fineTunedId, cost: 0.0225, contextInput: 1000, contextPercent: 0.78125 },
    { model: "gpt-4", cost: 0.06, contextInput: 64_000, contextPercent: 50 },
    { model: "openai:gpt-4", cost: 0.06, contextInput: 64_000, contextPercent: 50 },
  ])("$model", ({ model, cost, contextInput, contextPercent }) => {
    test("calculates live cost", () => {
      const tracker = new CallStatsTracker(createRegistry());
      tracker.startCall(model, usage.inputTokens);

      expect(tracker.calculateCurrentCallCost(usage.outputTokens)).toBeCloseTo(cost, 8);
    });

    test("accumulates completed-call cost", () => {
      const tracker = new CallStatsTracker(createRegistry());
      tracker.startCall(model, usage.inputTokens);
      tracker.endCall(usage);
      expect(tracker.totalCost).toBeCloseTo(cost, 8);

      tracker.startCall(model, usage.inputTokens);
      tracker.endCall(usage);
      expect(tracker.totalCost).toBeCloseTo(cost * 2, 8);
    });

    test("calculates context usage from registered limits", () => {
      const tracker = new CallStatsTracker(createRegistry());
      tracker.startCall(model, contextInput);

      expect(tracker.getContextUsagePercent()).toBeCloseTo(contextPercent, 8);
    });

    test("calculates nested cost and includes it in parent metrics", () => {
      const tracker = new NestedOperationTracker(createRegistry());
      tracker.addNestedAgent("nested", "parent", 1, model, 1, {
        inputTokens: usage.inputTokens,
      });
      tracker.updateNestedAgent("nested", { outputTokens: usage.outputTokens });

      expect(tracker.getNestedAgent("nested")?.cost).toBeCloseTo(cost, 8);
      expect(tracker.getAggregatedSubagentMetrics("parent").cost).toBeCloseTo(cost, 8);
    });
  });
});
