// Stub for the Stats tag: getPlatformStats, getQueueStats, getOrganisationStats. Numbers are
// deterministic (seeded, not random) so a page built against this renders the same chart on every
// reload rather than jittering — closer to what reviewing a real screenshot feels like.
import { organisations } from './mockData';
import { notFound, stubCall } from './stubClient';
import type {
  NotificationStatusSummary,
  OrganisationStats,
  PlatformStats,
  QueueStats,
  StatsSeriesPoint,
} from './types';

export type StatsPeriod = '24h' | '7d' | '30d';

const POINTS_BY_PERIOD: Record<StatsPeriod, number> = { '24h': 8, '7d': 7, '30d': 30 };

// A small deterministic pseudo-random sequence (mulberry32) so the series looks organic without
// being genuinely random across calls/reloads.
const seededSequence = (seed: number) => {
  let a = seed;
  return () => {
    a = Math.trunc(a);
    a = Math.trunc(a + 0x6d2b79f5);
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

const buildSeries = (period: StatsPeriod, peakReceived: number, seed: number): StatsSeriesPoint[] => {
  const count = POINTS_BY_PERIOD[period];
  const next = seededSequence(seed);
  const stepMs = period === '24h' ? 3 * 60 * 60 * 1000 : 24 * 60 * 60 * 1000;
  const start = Date.now() - (count - 1) * stepMs;

  return Array.from({ length: count }, (_, i) => {
    // Roughly bell-shaped across the window, peaking a little past the middle (matches the
    // wireframes' "peak at 09:00" / "peak Mon 9 Nov" examples), with a bit of seeded jitter.
    const t = i / (count - 1);
    const shape = Math.exp(-Math.pow((t - 0.45) * 2.2, 2));
    const jitter = 0.85 + next() * 0.3;
    const received = Math.round(peakReceived * shape * jitter);
    const dispatched = Math.round(received * (0.97 + next() * 0.02));
    const read = Math.round(dispatched * (0.3 + next() * 0.1));
    const validationFailed = Math.round(received * 0.0006 * (0.6 + next() * 0.8));
    const processingFailed = Math.round(received * 0.0007 * (0.6 + next() * 0.8));
    const dispatchFailed = Math.round(received * 0.0003 * (0.6 + next() * 0.8));

    const Counts: NotificationStatusSummary = {
      Received: received,
      DispatchedNotYetRead: Math.max(dispatched - read, 0),
      Read: read,
      ValidationFailed: validationFailed,
      ProcessingFailed: processingFailed,
      DispatchFailed: dispatchFailed,
    };
    return { Timestamp: new Date(start + i * stepMs).toISOString(), Counts };
  });
};

const sumSeries = (series: StatsSeriesPoint[]): NotificationStatusSummary =>
  series.reduce<NotificationStatusSummary>(
    (acc, point) => ({
      Received: acc.Received + point.Counts.Received,
      DispatchedNotYetRead: acc.DispatchedNotYetRead + point.Counts.DispatchedNotYetRead,
      Read: acc.Read + point.Counts.Read,
      ValidationFailed: acc.ValidationFailed + point.Counts.ValidationFailed,
      ProcessingFailed: acc.ProcessingFailed + point.Counts.ProcessingFailed,
      DispatchFailed: acc.DispatchFailed + point.Counts.DispatchFailed,
    }),
    { Received: 0, DispatchedNotYetRead: 0, Read: 0, ValidationFailed: 0, ProcessingFailed: 0, DispatchFailed: 0 }
  );

export const getPlatformStats = (period: StatsPeriod = '24h', signal?: AbortSignal): Promise<PlatformStats> =>
  stubCall(() => {
    const series = buildSeries(period, 175_000, 1);
    const totals = sumSeries(series);

    return {
      Totals: totals,
      ReadInMessageCentrePercent: Math.round(
        (totals.Read / Math.max(totals.DispatchedNotYetRead + totals.Read, 1)) * 100
      ),
      MedianReceivedToDispatchedSeconds: 2.4,
      Series: series,
      RejectedRequests: { RefusedAtMtls: 38, BlockedByWaf: 312 },
      ByOrganisation: organisations
        .filter((o) => o.Status === 'LIVE')
        .map((o, i) => {
          const orgSeries = buildSeries(period, 40_000 - i * 10_000, 10 + i);
          const orgTotals = sumSeries(orgSeries);
          const orgFailed = orgTotals.ValidationFailed + orgTotals.ProcessingFailed + orgTotals.DispatchFailed;
          return {
            OrganisationID: o.OrganisationID,
            DisplayName: o.DisplayName,
            Counts: orgTotals,
            FailureRate: Math.round((orgFailed / Math.max(orgTotals.Received, 1)) * 10_000) / 100,
          };
        }),
    };
  }, signal);

export const getQueueStats = (signal?: AbortSignal): Promise<QueueStats> =>
  stubCall(
    () => ({
      Queues: [
        { Name: 'Processing', Waiting: 12, InProgress: 40, DeadLetter: 0, OldestMessageAgeSeconds: 4 },
        { Name: 'GroupProcessing', Waiting: 0, InProgress: 0, DeadLetter: 0, OldestMessageAgeSeconds: 0 },
        { Name: 'Dispatch', Waiting: 1240, InProgress: 200, DeadLetter: 14, OldestMessageAgeSeconds: 190 },
        { Name: 'Analytics', Waiting: 85, InProgress: 30, DeadLetter: 0, OldestMessageAgeSeconds: 22 },
      ],
    }),
    signal
  );

export const getOrganisationStats = (
  orgId: string,
  period: StatsPeriod = '7d',
  signal?: AbortSignal
): Promise<OrganisationStats> =>
  stubCall(() => {
    if (!organisations.some((o) => o.OrganisationID === orgId)) {
      notFound('Organisation', orgId);
    }
    const seed = orgId.split('').reduce((acc, c) => acc + (c.codePointAt(0) ?? 0), 0);
    const series = buildSeries(period, 40_000, seed);
    const totals = sumSeries(series);
    return {
      Totals: totals,
      ReadInMessageCentrePercent: Math.round(
        (totals.Read / Math.max(totals.DispatchedNotYetRead + totals.Read, 1)) * 100
      ),
      Series: series,
    };
  }, signal);
