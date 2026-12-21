/**
 * Small, explainable rewards for observed productivity activity.
 *
 * Email and upcoming calendar events are awareness signals only. They do not
 * prove that the user completed productive work, so only completed Tasks can
 * produce a reward here.
 */

export const TASK_COMPLETION_REWARD = 2;
export const DAILY_PRODUCTIVITY_REWARD_CAP = 20;

export interface CompletedTaskSignal {
  completedAt: number;
  taskId: string;
  taskListId: string;
}

export interface ProductivityRewardDecision {
  amount: number;
  dedupeKey: string;
  explanation: string;
  granted: boolean;
  reason: "awarded" | "daily_cap_reached" | "invalid_signal";
}

/**
 * Decide a reward for one newly observed completed Google Task.
 *
 * `dailyGranted` must be loaded from the caller's durable ledger for the
 * current local day. The caller persists a granted decision and its dedupe key
 * atomically with the unseen provider signal.
 */
export function decideCompletedTaskReward(
  signal: CompletedTaskSignal,
  dailyGranted: number,
  dailyCap = DAILY_PRODUCTIVITY_REWARD_CAP,
): ProductivityRewardDecision {
  const taskListId = signal.taskListId.trim();
  const taskId = signal.taskId.trim();
  const dedupeKey = taskListId.length > 0 && taskId.length > 0
    ? `google-tasks:completed:${encodeURIComponent(taskListId)}:${encodeURIComponent(taskId)}`
    : "google-tasks:completed:invalid";

  if (
    taskListId.length === 0 ||
    taskId.length === 0 ||
    !Number.isFinite(signal.completedAt) ||
    signal.completedAt < 0 ||
    !Number.isFinite(dailyGranted) ||
    dailyGranted < 0 ||
    !Number.isFinite(dailyCap) ||
    dailyCap < 0
  ) {
    return {
      amount: 0,
      dedupeKey,
      explanation: "This task activity could not be verified, so no reward was granted.",
      granted: false,
      reason: "invalid_signal",
    };
  }

  const remaining = Math.max(0, dailyCap - dailyGranted);
  const amount = Math.min(TASK_COMPLETION_REWARD, remaining);
  if (amount === 0) {
    return {
      amount: 0,
      dedupeKey,
      explanation: "Today's productivity reward limit has been reached.",
      granted: false,
      reason: "daily_cap_reached",
    };
  }

  return {
    amount,
    dedupeKey,
    explanation: amount === TASK_COMPLETION_REWARD
      ? "Google Task completed. Your pet earned 2 coins."
      : `Google Task completed. Your pet earned ${amount} coin${amount === 1 ? "" : "s"}, up to today's limit.`,
    granted: true,
    reason: "awarded",
  };
}
