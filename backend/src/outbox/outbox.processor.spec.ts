import { Test, TestingModule } from '@nestjs/testing';
import { getQueueToken } from '@nestjs/bullmq';
import { OutboxProcessor, OUTBOX_RELAY_INTERVAL_MS } from './outbox.processor';
import { OutboxRelayService } from './outbox-relay.service';

describe('OutboxProcessor', () => {
  let processor: OutboxProcessor;
  const outboxRelayService = {
    processPendingEvents: jest.fn().mockResolvedValue({
      claimed: 1,
      processed: 1,
      retried: 0,
      deadLettered: 0,
    }),
  };
  const outboxQueue = {
    upsertJobScheduler: jest.fn().mockResolvedValue({}),
    add: jest.fn().mockResolvedValue({}),
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        OutboxProcessor,
        { provide: OutboxRelayService, useValue: outboxRelayService },
        { provide: getQueueToken('outbox'), useValue: outboxQueue },
      ],
    }).compile();

    processor = module.get<OutboxProcessor>(OutboxProcessor);
  });

  it('registers the repeatable outbox relay sweeper on bootstrap', async () => {
    await processor.onApplicationBootstrap();

    expect(outboxQueue.upsertJobScheduler).toHaveBeenCalledWith(
      'outbox-relay-sweeper',
      { every: OUTBOX_RELAY_INTERVAL_MS },
      { name: 'relayOutbox', data: {} },
    );
    expect(outboxQueue.add).toHaveBeenCalledWith(
      'relayOutbox',
      {},
      expect.objectContaining({ jobId: expect.stringContaining('outbox-relay-startup-') }),
    );
  });

  it('invokes processPendingEvents on relayOutbox jobs', async () => {
    await processor.process({ id: 'o1', name: 'relayOutbox', data: {} } as any);
    expect(outboxRelayService.processPendingEvents).toHaveBeenCalledWith(50);
  });
});
