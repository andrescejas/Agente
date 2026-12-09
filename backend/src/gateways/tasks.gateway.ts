import { CloudTasksClient } from '@google-cloud/tasks';

export interface EnqueueTurnTaskInput {
  tenantId: string;
  conversationId: string;
  phoneNumberId: string;
  expectedDebounceVersion: number;
  delaySeconds: number;
}

export interface TasksGateway {
  enqueueTurnTask(input: EnqueueTurnTaskInput): Promise<void>;
}

export class CloudTasksGateway implements TasksGateway {
  private readonly client = new CloudTasksClient();

  constructor(
    private readonly config: {
      projectId: string;
      location: string;
      queueName: string;
      workerBaseUrl: string;
      serviceAccountEmail: string;
    },
  ) {}

  async enqueueTurnTask(input: EnqueueTurnTaskInput): Promise<void> {
    const parent = this.client.queuePath(
      this.config.projectId,
      this.config.location,
      this.config.queueName,
    );

    const scheduleTimeSeconds = Math.floor(Date.now() / 1000) + input.delaySeconds;
    const url = `${this.config.workerBaseUrl.replace(/\/$/, '')}/internal/tasks/process-turn`;

    await this.client.createTask({
      parent,
      task: {
        scheduleTime: { seconds: scheduleTimeSeconds },
        httpRequest: {
          httpMethod: 'POST',
          url,
          headers: { 'Content-Type': 'application/json' },
          body: Buffer.from(
            JSON.stringify({
              tenantId: input.tenantId,
              conversationId: input.conversationId,
              phoneNumberId: input.phoneNumberId,
              expectedDebounceVersion: input.expectedDebounceVersion,
            }),
          ).toString('base64'),
          oidcToken: {
            serviceAccountEmail: this.config.serviceAccountEmail,
            audience: this.config.workerBaseUrl,
          },
        },
      },
    });
  }
}

export class InMemoryTasksGateway implements TasksGateway {
  public readonly enqueued: EnqueueTurnTaskInput[] = [];

  async enqueueTurnTask(input: EnqueueTurnTaskInput): Promise<void> {
    this.enqueued.push(input);
  }
}

/**
 * Simulador local de Cloud Tasks usando setTimeout para pruebas en localhost.
 */
export class LocalTimerTasksGateway implements TasksGateway {
  constructor(
    private readonly onFire: (input: EnqueueTurnTaskInput) => Promise<void>,
    private readonly overrideDelaySec?: number,
  ) {}

  async enqueueTurnTask(input: EnqueueTurnTaskInput): Promise<void> {
    const delayMs = (this.overrideDelaySec ?? input.delaySeconds) * 1000;
    setTimeout(() => {
      this.onFire(input).catch((err) => {
        console.error('[LocalTimerTasksGateway] Error ejecutando turno:', err);
      });
    }, delayMs);
  }
}
