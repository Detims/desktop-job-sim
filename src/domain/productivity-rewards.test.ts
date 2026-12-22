import { describe, expect, it } from "vitest";

import {
  DAILY_PRODUCTIVITY_REWARD_CAP,
  decideCompletedTaskReward,
  TASK_COMPLETION_REWARD,
} from "./productivity-rewards.js";

describe("completed Google Task reward policy", () => {
  const signal = {
    completedAt: 1_800_000_000_000,
    taskId: "task/one",
    taskListId: "list one",
  };

  it("grants a small deterministic reward with an idempotency key", () => {
    const result = decideCompletedTaskReward(signal, 0);
    expect(result).toEqual({
      amount: TASK_COMPLETION_REWARD,
      dedupeKey: "google-tasks:completed:list%20one:task%2Fone",
      explanation: "Google Task completed. Your pet earned 2 coins.",
      granted: true,
      reason: "awarded",
    });
    expect(decideCompletedTaskReward(signal, 0)).toEqual(result);
  });

  it("caps the final grant at the remaining daily budget", () => {
    expect(decideCompletedTaskReward(signal, DAILY_PRODUCTIVITY_REWARD_CAP - 1)).toMatchObject({
      amount: 1,
      granted: true,
      reason: "awarded",
    });
  });

  it("does not grant after the daily cap is reached", () => {
    expect(decideCompletedTaskReward(signal, DAILY_PRODUCTIVITY_REWARD_CAP)).toMatchObject({
      amount: 0,
      granted: false,
      reason: "daily_cap_reached",
    });
  });

  it("rejects missing identity and invalid activity times", () => {
    expect(decideCompletedTaskReward({ ...signal, taskId: " " }, 0).reason).toBe("invalid_signal");
    expect(decideCompletedTaskReward({ ...signal, completedAt: Number.NaN }, 0).reason).toBe("invalid_signal");
  });

  it("rejects invalid caller budget values", () => {
    expect(decideCompletedTaskReward(signal, -1).reason).toBe("invalid_signal");
    expect(decideCompletedTaskReward(signal, 0, Number.NaN).reason).toBe("invalid_signal");
  });
});
