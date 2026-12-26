import { Injectable } from '@nestjs/common';

const HISTOGRAM_BUCKETS_MS = [10, 25, 50, 100, 250, 500, 1000, 2500, 5000];

interface HistogramState {
  buckets: number[];
  sum: number;
  count: number;
}

function createHistogram(): HistogramState {
  return {
    buckets: new Array(HISTOGRAM_BUCKETS_MS.length).fill(0),
    sum: 0,
    count: 0,
  };
}

function observeHistogram(state: HistogramState, valueMs: number): void {
  const safeVal = Math.max(0, Number.isFinite(valueMs) ? valueMs : 0);
  state.sum += safeVal;
  state.count += 1;
  for (let i = 0; i < HISTOGRAM_BUCKETS_MS.length; i += 1) {
    if (safeVal <= HISTOGRAM_BUCKETS_MS[i]) {
      state.buckets[i] += 1;
    }
  }
}

function formatHistogram(name: string, help: string, state: HistogramState): string[] {
  const lines = [`# HELP ${name} ${help}`, `# TYPE ${name} histogram`];
  for (let i = 0; i < HISTOGRAM_BUCKETS_MS.length; i += 1) {
    lines.push(`${name}_bucket{le="${HISTOGRAM_BUCKETS_MS[i]}"} ${state.buckets[i]}`);
  }
  lines.push(`${name}_bucket{le="+Inf"} ${state.count}`);
  lines.push(`${name}_sum ${Math.round(state.sum * 100) / 100}`);
  lines.push(`${name}_count ${state.count}`);
  return lines;
}

@Injectable()
export class MetricsService {
  private readonly httpRequests = new Map<string, number>();
  private readonly httpDuration = createHistogram();
  private readonly bidsTotal = new Map<string, number>();
  private readonly bidDuration = createHistogram();
  private readonly outboxTotal = new Map<string, number>();

  recordHttpRequest(method: string, statusCode: number, durationMs: number): void {
    const key = `${method.toUpperCase()}|${statusCode}`;
    this.httpRequests.set(key, (this.httpRequests.get(key) ?? 0) + 1);
    observeHistogram(this.httpDuration, durationMs);
  }

  recordBid(outcome: 'placed' | 'replayed' | 'error', durationMs: number): void {
    this.bidsTotal.set(outcome, (this.bidsTotal.get(outcome) ?? 0) + 1);
    observeHistogram(this.bidDuration, durationMs);
  }

  recordOutboxBatch(summary: { processed: number; retried: number; deadLettered: number }): void {
    if (summary.processed > 0) {
      this.outboxTotal.set(
        'processed',
        (this.outboxTotal.get('processed') ?? 0) + summary.processed,
      );
    }
    if (summary.retried > 0) {
      this.outboxTotal.set('retried', (this.outboxTotal.get('retried') ?? 0) + summary.retried);
    }
    if (summary.deadLettered > 0) {
      this.outboxTotal.set(
        'dead_letter',
        (this.outboxTotal.get('dead_letter') ?? 0) + summary.deadLettered,
      );
    }
  }

  renderPrometheus(): string {
    const lines: string[] = [];

    lines.push('# HELP http_requests_total Total HTTP requests processed');
    lines.push('# TYPE http_requests_total counter');
    for (const [key, count] of [...this.httpRequests.entries()].sort()) {
      const [method, status] = key.split('|');
      lines.push(`http_requests_total{method="${method}",status="${status}"} ${count}`);
    }

    lines.push(
      ...formatHistogram(
        'http_request_duration_ms',
        'HTTP request duration in milliseconds',
        this.httpDuration,
      ),
    );

    lines.push('# HELP auction_bids_total Total bid placement attempts by outcome');
    lines.push('# TYPE auction_bids_total counter');
    for (const [outcome, count] of [...this.bidsTotal.entries()].sort()) {
      lines.push(`auction_bids_total{outcome="${outcome}"} ${count}`);
    }

    lines.push(
      ...formatHistogram(
        'auction_bid_duration_ms',
        'Bid transaction duration in milliseconds',
        this.bidDuration,
      ),
    );

    lines.push('# HELP outbox_events_processed_total Total outbox relay outcomes');
    lines.push('# TYPE outbox_events_processed_total counter');
    for (const [status, count] of [...this.outboxTotal.entries()].sort()) {
      lines.push(`outbox_events_processed_total{status="${status}"} ${count}`);
    }

    const mem = process.memoryUsage();
    lines.push('# HELP process_uptime_seconds Process uptime in seconds');
    lines.push('# TYPE process_uptime_seconds gauge');
    lines.push(`process_uptime_seconds ${Math.round(process.uptime())}`);

    lines.push('# HELP process_resident_memory_bytes Resident memory size in bytes');
    lines.push('# TYPE process_resident_memory_bytes gauge');
    lines.push(`process_resident_memory_bytes ${mem.rss}`);

    return `${lines.join('\n')}\n`;
  }
}
