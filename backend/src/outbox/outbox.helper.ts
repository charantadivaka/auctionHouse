import { randomUUID } from 'crypto';
import { EntityManager } from 'typeorm';
import { OutboxEvent, OutboxEventStatus } from './outbox-event.entity';
import { OutboxEventType } from './outbox-event.types';

export interface EnqueueOutboxEventInput {
  aggregateType: string;
  aggregateId: string;
  eventType: OutboxEventType;
  payload: Record<string, unknown>;
  maxAttempts?: number;
}

export async function enqueueOutboxEvent(
  manager: EntityManager,
  input: EnqueueOutboxEventInput,
): Promise<OutboxEvent> {
  const event = manager.create(OutboxEvent, {
    id: randomUUID(),
    aggregateType: input.aggregateType,
    aggregateId: input.aggregateId,
    eventType: input.eventType,
    payload: input.payload,
    status: OutboxEventStatus.PENDING,
    attempts: 0,
    maxAttempts: input.maxAttempts ?? 5,
    nextAttemptAt: new Date(),
    lastError: null,
    processedAt: null,
  });
  return manager.save(OutboxEvent, event);
}
