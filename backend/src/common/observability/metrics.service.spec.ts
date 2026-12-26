import { MetricsService } from './metrics.service';

describe('MetricsService', () => {
  it('renders Prometheus counters, histograms, and runtime gauges', () => {
    const metrics = new MetricsService();
    metrics.recordHttpRequest('GET', 200, 18.4);
    metrics.recordHttpRequest('POST', 201, 145.2);
    metrics.recordBid('placed', 42);
    metrics.recordBid('replayed', 5);
    metrics.recordOutboxBatch({ processed: 3, retried: 1, deadLettered: 0 });

    const output = metrics.renderPrometheus();
    expect(output).toContain('http_requests_total{method="GET",status="200"} 1');
    expect(output).toContain('http_requests_total{method="POST",status="201"} 1');
    expect(output).toContain('http_request_duration_ms_count 2');
    expect(output).toContain('auction_bids_total{outcome="placed"} 1');
    expect(output).toContain('auction_bids_total{outcome="replayed"} 1');
    expect(output).toContain('auction_bid_duration_ms_count 2');
    expect(output).toContain('outbox_events_processed_total{status="processed"} 3');
    expect(output).toContain('outbox_events_processed_total{status="retried"} 1');
    expect(output).toContain('process_uptime_seconds');
    expect(output).toContain('process_resident_memory_bytes');
  });
});
