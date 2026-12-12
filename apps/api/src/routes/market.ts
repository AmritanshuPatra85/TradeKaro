import { Router, type Request, type Response } from "express";
import { CandleResponseSchema, CandleSchema, type Candle, type Market, TimeframeSchema, type Timeframe } from "@tradekaro/shared";
import { supabaseAdmin } from "../lib/supabase";
import { isAllowedSymbol } from "../lib/symbols";

const DEFAULT_LIMIT = 500;
const MAX_LIMIT = 1000;
// Upper bound on 1m source rows read per request (15 sequential pages of 1000).
// Larger timeframes are clamped to fit, e.g. 1h returns at most 250 bars.
export const MAX_SOURCE_ROWS = 15_000;

interface CandleRow {
  symbol: string;
  market: string;
  timeframe: string;
  bucket_start: string;
  open: number;
  high: number;
  low: number;
  close: number;
}

export interface CandleQuery {
  market: Market;
  symbol: string;
  timeframe: Timeframe;
  limit: number;
}

export type CandleReader = (query: CandleQuery) => Promise<Candle[]>;

function parseSingleQueryValue(value: unknown): string | null {
  return typeof value === "string" ? value.trim() : null;
}

export function parseCandleQuery(req: Request): CandleQuery | string {
  const marketValue = parseSingleQueryValue(req.query.market);
  if (marketValue !== "NSE" && marketValue !== "CRYPTO") {
    return "market must be NSE or CRYPTO";
  }

  const symbolValue = parseSingleQueryValue(req.query.symbol);
  if (!symbolValue) return "symbol is required";
  const symbol = symbolValue.toUpperCase();
  if (!isAllowedSymbol(marketValue, symbol)) {
    return `${symbol} is not a supported ${marketValue} symbol`;
  }

  let limit = DEFAULT_LIMIT;
  if (req.query.limit !== undefined) {
    const value = parseSingleQueryValue(req.query.limit);
    if (!value || !/^\d+$/.test(value)) {
      return `limit must be a whole number from 1 to ${MAX_LIMIT}`;
    }
    limit = Number(value);
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > MAX_LIMIT) {
      return `limit must be a whole number from 1 to ${MAX_LIMIT}`;
    }
  }

  const timeframeValue = req.query.timeframe === undefined ? "1m" : parseSingleQueryValue(req.query.timeframe);
  const timeframe = TimeframeSchema.safeParse(timeframeValue);
  if (!timeframe.success) return "timeframe must be 1m, 5m, 15m, or 1h";

  const maxForTimeframe = Math.floor(MAX_SOURCE_ROWS / TIMEFRAME_MINUTES[timeframe.data]);
  return { market: marketValue, symbol, timeframe: timeframe.data, limit: Math.min(limit, maxForTimeframe) };
}

const TIMEFRAME_MINUTES: Record<Timeframe, number> = { "1m": 1, "5m": 5, "15m": 15, "1h": 60 };
const NSE_UTC_OFFSET_MS = 5.5 * 60 * 60 * 1000;
const NSE_SESSION_START_MS = (9 * 60 + 15) * 60 * 1000;

function bucketStartFor(timestamp: number, market: Market, intervalMs: number): number {
  if (market === "CRYPTO") return Math.floor(timestamp / intervalMs) * intervalMs;
  // NSE intraday bars align to the 09:15 IST session open (including 1h bars).
  const ist = new Date(timestamp + NSE_UTC_OFFSET_MS);
  const dayStartUtc = Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate());
  const sessionStart = dayStartUtc + NSE_SESSION_START_MS - NSE_UTC_OFFSET_MS;
  return sessionStart + Math.floor((timestamp - sessionStart) / intervalMs) * intervalMs;
}

export function aggregateCandles(candles: Candle[], market: Market, timeframe: Timeframe, limit: number): Candle[] {
  if (timeframe === "1m") return [...candles].sort((left, right) => left.bucketStart - right.bucketStart).slice(-limit);
  const intervalMs = TIMEFRAME_MINUTES[timeframe] * 60_000;
  const ordered = [...candles].sort((left, right) => left.bucketStart - right.bucketStart);
  const buckets = new Map<number, Candle>();
  for (const candle of ordered) {
    const bucketStart = bucketStartFor(candle.bucketStart, market, intervalMs);
    const current = buckets.get(bucketStart);
    if (!current) {
      buckets.set(bucketStart, { ...candle, timeframe, bucketStart });
      continue;
    }
    current.high = Math.max(current.high, candle.high);
    current.low = Math.min(current.low, candle.low);
    current.close = candle.close;
  }
  return [...buckets.values()].slice(-limit);
}

export function mapCandleRow(row: CandleRow): Candle {
  const bucketStart = Date.parse(row.bucket_start);
  return CandleSchema.parse({
    symbol: row.symbol,
    market: row.market,
    timeframe: row.timeframe,
    bucketStart,
    open: Number(row.open),
    high: Number(row.high),
    low: Number(row.low),
    close: Number(row.close),
  });
}

const readPersistedCandles: CandleReader = async ({ market, symbol, timeframe, limit }) => {
  const sourceLimit = limit * TIMEFRAME_MINUTES[timeframe];
  const rows: CandleRow[] = [];
  for (let offset = 0; offset < sourceLimit; offset += 1000) {
    const pageLimit = Math.min(1000, sourceLimit - offset);
    const { data, error } = await supabaseAdmin
      .from("candles")
      .select("symbol, market, timeframe, bucket_start, open, high, low, close")
      .eq("market", market)
      .eq("symbol", symbol)
      .eq("timeframe", "1m")
      // Read enough persisted source bars to cover the requested output window.
      .order("bucket_start", { ascending: false })
      .range(offset, offset + pageLimit - 1);
    if (error) throw error;
    const page = (data ?? []) as CandleRow[];
    rows.push(...page);
    if (page.length < pageLimit) break;
  }
  return rows.map(mapCandleRow);
};

export function createMarketRouter(readCandles: CandleReader = readPersistedCandles) {
  const router = Router();

  router.get("/market/candles", async (req: Request, res: Response) => {
    const query = parseCandleQuery(req);
    if (typeof query === "string") return res.status(400).json({ error: query });

    try {
      const sourceCandles = await readCandles(query);
      const candles = aggregateCandles(sourceCandles, query.market, query.timeframe, query.limit)
        .sort((left, right) => left.bucketStart - right.bucketStart);
      return res.json(CandleResponseSchema.parse({ market: query.market, symbol: query.symbol, timeframe: query.timeframe, candles }));
    } catch (error) {
      console.error("[market] failed to read candles:", error);
      return res.status(500).json({ error: "Could not load market candles" });
    }
  });

  return router;
}

export default createMarketRouter();
