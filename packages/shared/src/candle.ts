import { z } from "zod";
import { MarketSchema } from "./schemas";

export const TimeframeSchema = z.enum(["1m", "5m", "15m", "1h"]);
export type Timeframe = z.infer<typeof TimeframeSchema>;

export const CandleSchema = z.object({
  symbol: z.string(),
  market: MarketSchema,
  timeframe: TimeframeSchema,
  bucketStart: z.number(), // epoch ms — start of the requested timeframe bucket
  open: z.number(),
  high: z.number(),
  low: z.number(),
  close: z.number(),
});
export type Candle = z.infer<typeof CandleSchema>;


export const CandleResponseSchema = z.object({
  market: MarketSchema,
  symbol: z.string(),
  timeframe: TimeframeSchema,
  candles: z.array(CandleSchema),
});
export type CandleResponse = z.infer<typeof CandleResponseSchema>;
