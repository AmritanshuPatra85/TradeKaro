import path from "path";
import http from "http";
import dotenv from "dotenv";
import type { NextFunction, Request, Response } from "express";
dotenv.config({ path: path.resolve(__dirname, "../../../.env") });

// Last-resort logging. Express 5 forwards rejected route handlers to the error
// middleware below; these catch anything outside a request (timers, subscribers).
process.on("unhandledRejection", (reason: unknown) => {
  console.error("[api] unhandled promise rejection:", reason);
});

async function startApi() {
  // Load environment before importing modules that create Supabase/Redis clients.
  const [expressModule, corsModule, orders, portfolio, trades, watchlist, leaderboard, leaderboardRooms, market, realtime, engine, fx, corsConfig, limits] = await Promise.all([
    import("express"), import("cors"), import("./routes/orders"), import("./routes/portfolio"),
    import("./routes/trades"), import("./routes/watchlist"), import("./routes/leaderboard"), import("./routes/leaderboard-rooms"),
    import("./routes/market"), import("./realtime/socket"), import("./leaderboard/engine"),
    import("./fx/rate"), import("./lib/cors"), import("./lib/rateLimit"),
  ]);
  const express = expressModule.default;
  const app = express();
  // Trust only private-network proxies (Caddy in docker-compose) for req.ip,
  // so public clients cannot spoof X-Forwarded-For to dodge rate limits.
  app.set("trust proxy", process.env.TRUST_PROXY ?? "loopback, linklocal, uniquelocal");
  app.disable("x-powered-by");

  const origins = corsConfig.allowedOrigins();
  app.use(corsModule.default({ origin: origins }));
  app.use(express.json({ limit: "16kb" }));

  app.get("/health", (_req, res) => {
    res.json({ status: "ok", service: "tradekaro-api" });
  });

  app.use(limits.rateLimit({ name: "global", windowMs: 60_000, max: 300 }));
  app.use("/market/candles", limits.rateLimit({ name: "candles", windowMs: 60_000, max: 30 }));

  app.use(orders.default);
  app.use(portfolio.default);
  app.use(trades.default);
  app.use(watchlist.default);
  app.use(leaderboard.default);
  app.use(leaderboardRooms.default);
  app.use(market.default);

  app.use((_req: Request, res: Response) => {
    res.status(404).json({ error: "not found" });
  });

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    const status = typeof err === "object" && err && "status" in err && typeof err.status === "number" ? err.status : 500;
    if (status >= 500) console.error("[api] request failed:", err);
    if (res.headersSent) return;
    res.status(status).json({ error: status >= 500 ? "internal error" : "bad request" });
  });

  const server = http.createServer(app);
  realtime.attachRealtime(server, origins);

  const PORT = process.env.PORT ?? 4000;
  server.listen(PORT, () => {
    console.log(`[api] listening on port ${PORT}`);
    void fx.startFxRateProvider()
      .then(() => engine.startLeaderboard())
      .catch((err: unknown) => console.error("[leaderboard] failed to start:", err));
  });
}

void startApi().catch((err: unknown) => {
  console.error("[api] failed to start:", err);
  process.exitCode = 1;
});
