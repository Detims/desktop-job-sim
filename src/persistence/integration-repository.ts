import type {
  GmailMessageReference,
  IntegrationDurableState,
} from "../shared/integration-types.js";

export interface IntegrationRepository {
  loadIntegrationState(): IntegrationDurableState;
  recordCompletedTaskReward(input: {
    dailyCap: number;
    dailyEnd: number;
    dailyStart: number;
    rewardPerTask: number;
    signalKey: string;
    completedAt: number;
  }): { amount: number; duplicate: boolean };
  loadProductivityRewardsSince(startAt: number): number;
  loadPendingGmailMessageIds(messageIds: readonly string[]): string[];
  markGmailMessagesAnnounced(messageIds: readonly string[], announcedAt: number): void;
  recordDetectedGmailMessages(messages: readonly GmailMessageReference[]): number;
  saveIntegrationSync(syncAt: number): void;
}
