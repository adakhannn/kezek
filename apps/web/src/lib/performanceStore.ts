import 'server-only';
import { getUpstashRedisToken, getUpstashRedisUrl } from '@/lib/env';
import { histogramPercentile, isAllowedOperation, metricBounds, SERIES, type MetricSource, type PerformanceSample, type PerformanceStat } from '@/lib/performanceCore';

export const PERFORMANCE_TIMEOUT_MS = 500;
export const PERFORMANCE_RETENTION_MINUTES = 15;
export const PERFORMANCE_WINDOW_MINUTES = 5;
const KEY = 'performance:v2';
const seriesName = (source: MetricSource, operation: string) => `${source}:${operation}`;

// Redis TIME owns bucket placement. Input timestamps and process clocks cannot
// select a bucket or lengthen retention. One bounded hash per minute for all series.
// The provider bills every call inside a script (RATE_LIMITING.md): a sample is one read
// of its six fields and one write, not a command per field.
export const PERFORMANCE_WRITE_SCRIPT = `
local time = redis.call('TIME')
local minute = math.floor(tonumber(time[1]) / 60)
local key = KEYS[1] .. ':' .. minute
local series, value = ARGV[1] .. ':', tonumber(ARGV[2])
local outcome, bucket = series .. ARGV[3], series .. 'b' .. ARGV[4]
local old = redis.call('HMGET', key, series .. 'count', outcome, bucket, series .. 'sum', series .. 'min', series .. 'max')
local count = tonumber(old[1] or '0')
local saturated = count >= 10000000
if not saturated then
  local function plain(number) return string.format('%.17g', number) end
  redis.call('HSET', key,
    series .. 'count', plain(count + 1),
    outcome, plain(tonumber(old[2] or '0') + 1),
    bucket, plain(tonumber(old[3] or '0') + 1),
    series .. 'sum', plain(tonumber(old[4] or '0') + value),
    series .. 'min', plain(math.min(tonumber(old[5] or ARGV[2]), value)),
    series .. 'max', plain(math.max(tonumber(old[6] or ARGV[2]), value)))
end
-- The first sample of a series sets the fixed expiry of its minute; the later ones find it there.
if count == 0 or saturated then redis.call('EXPIREAT', key, (minute + 15) * 60) end
return saturated and 0 or 1
`;

// Five completed minutes, excluding the current partial minute. Bounded work:
// 5 buckets x 15 fixed series x 22 fields in 5 reads; no SCAN, raw events or dynamic labels.
export const PERFORMANCE_READ_SCRIPT = `
local time = redis.call('TIME')
local minute = math.floor(tonumber(time[1]) / 60)
local names = {'count', 'error', 'unknown', 'sum', 'min', 'max'}
for i = 0, 15 do names[#names + 1] = 'b' .. i end
local fields, rows = {}, {}
for s, series in ipairs(ARGV) do
  rows[s] = {}
  for n, name in ipairs(names) do
    fields[#fields + 1] = series .. ':' .. name
    rows[s][n] = 0
  end
end
for bucket = minute - 5, minute - 1 do
  local values = redis.call('HMGET', KEYS[1] .. ':' .. bucket, unpack(fields))
  for s, row in ipairs(rows) do
    local at = (s - 1) * #names
    if values[at + 1] then
      local low, high = tonumber(values[at + 5] or '0'), tonumber(values[at + 6] or '0')
      row[5] = row[1] == 0 and low or math.min(row[5], low)
      row[6] = math.max(row[6], high)
      for n = 1, #names do
        if n ~= 5 and n ~= 6 then row[n] = row[n] + tonumber(values[at + n] or '0') end
      end
    end
  end
end
for _, row in ipairs(rows) do
  for n = 4, 6 do row[n] = tostring(row[n]) end
end
return {tonumber(time[1]) * 1000 + math.floor(tonumber(time[2]) / 1000), (minute - 5) * 60000, minute * 60000, rows}
`;

export class PerformanceStoreUnavailable extends Error {
    constructor() { super('Shared performance metrics unavailable'); }
}

async function evaluate(script: string, keys: string[], args: (number | string)[]): Promise<unknown> {
    const url = getUpstashRedisUrl();
    const token = getUpstashRedisToken();
    if (!url || !token) throw new PerformanceStoreUnavailable();
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
        const operation = (async () => {
            const { Redis } = await import('@upstash/redis');
            return new Redis({ url, token, retry: false, enableAutoPipelining: false, enableTelemetry: false, signal: controller.signal }).eval(script, keys, args);
        })();
        const deadline = new Promise<never>((_resolve, reject) => {
            timer = setTimeout(() => { controller.abort(); reject(new PerformanceStoreUnavailable()); }, PERFORMANCE_TIMEOUT_MS);
        });
        return await Promise.race([operation, deadline]);
    } catch { throw new PerformanceStoreUnavailable(); }
    finally { if (timer) clearTimeout(timer); }
}

export async function recordPerformanceSample(source: MetricSource, sample: PerformanceSample): Promise<void> {
    if (!isAllowedOperation(source, sample.operation) || !Number.isFinite(sample.value) || sample.value < 0 ||
        sample.value > metricBounds(sample.operation).at(-1)! || !['success', 'error', 'unknown'].includes(sample.outcome)) throw new PerformanceStoreUnavailable();
    const bucket = metricBounds(sample.operation).findIndex(limit => sample.value <= limit);
    const result = await evaluate(PERFORMANCE_WRITE_SCRIPT, [KEY], [seriesName(source, sample.operation), sample.value, sample.outcome, bucket]);
    if (result !== 1) throw new PerformanceStoreUnavailable();
}

export type PerformanceSnapshot = { stats: PerformanceStat[]; timestamp: number; windowStart: number; windowEnd: number; status: 'observed' | 'no_data'; storage: 'shared-redis'; percentilesApproximate: true };
export async function readPerformanceSnapshot(): Promise<PerformanceSnapshot> {
    const value = await evaluate(PERFORMANCE_READ_SCRIPT, [KEY], SERIES.map(series => seriesName(series.source, series.operation)));
    if (!Array.isArray(value) || value.length !== 4) throw new PerformanceStoreUnavailable();
    const [timestamp, windowStart, windowEnd, rows] = value;
    if (![timestamp, windowStart, windowEnd].every(item => typeof item === 'number' && Number.isSafeInteger(item) && item > 0) ||
        windowEnd % 60000 !== 0 || windowEnd - windowStart !== PERFORMANCE_WINDOW_MINUTES * 60000 || timestamp < windowEnd || timestamp >= windowEnd + 60000 ||
        !Array.isArray(rows) || rows.length !== SERIES.length) throw new PerformanceStoreUnavailable();
    const stats: PerformanceStat[] = [];
    rows.forEach((raw: unknown, index: number) => {
        if (!Array.isArray(raw) || raw.length !== 22 || raw.some(item => !['number', 'string'].includes(typeof item) || item === '')) throw new PerformanceStoreUnavailable();
        const numbers = raw.map(Number);
        if (numbers.some(item => !Number.isFinite(item) || item < 0)) throw new PerformanceStoreUnavailable();
        const [count, errors, unknownCount, sum, minDuration, maxDuration, ...histogram] = numbers;
        if (![count, errors, unknownCount, ...histogram].every(Number.isSafeInteger) || count > 50000000 || errors + unknownCount > count ||
            histogram.reduce((total, n) => total + n, 0) !== count || minDuration > maxDuration) throw new PerformanceStoreUnavailable();
        if (!count) {
            if (sum || minDuration || maxDuration) throw new PerformanceStoreUnavailable();
            return;
        }
        const series = SERIES[index];
        const bounds = metricBounds(series.operation);
        if (maxDuration > bounds.at(-1)! || sum < minDuration * count - 0.001 || sum > maxDuration * count + 0.001) throw new PerformanceStoreUnavailable();
        stats.push({ ...series, unit: series.operation === 'CLS' ? 'score' : 'ms', count, unknownCount,
            avgDuration: sum / count, minDuration, maxDuration,
            p95Duration: histogramPercentile(bounds, histogram, count, 0.95), p99Duration: histogramPercentile(bounds, histogram, count, 0.99),
            errorRate: errors / count, percentilesApproximate: true });
    });
    return { stats, timestamp, windowStart, windowEnd, status: stats.length ? 'observed' : 'no_data', storage: 'shared-redis', percentilesApproximate: true };
}
