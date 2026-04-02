export interface GitHubWebhookRequest {
  readonly deliveryId: string;
  readonly eventName: string;
  readonly signature: string;
  readonly body: string;
}

export interface AcceptedWebhookRun {
  readonly status: 'accepted';
  readonly deliveryId: string;
  readonly reviewRunId: string;
}

export interface GitHubWebhookHandler {
  handleDelivery(input: GitHubWebhookRequest): Promise<AcceptedWebhookRun>;
}

export function createGitHubWebhookHandler(): GitHubWebhookHandler {
  return {
    async handleDelivery(_input) {
      throw new Error('S01_WEBHOOK_HANDLER_NOT_IMPLEMENTED');
    },
  };
}
