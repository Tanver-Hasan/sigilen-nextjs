## Monitor shared sessions (alpha.1)

Install observers once per server configuration, not per request. The SDK does not open a metrics endpoint or ship data to a third party. Cookie-only sessions do not perform store calls.

| Signal | What it means |
| --- | --- |
| `get` with `miss` | The store returned no session. This is expected after logout or expiry, not a database outage. |
| `get`, `set`, `delete` or `deleteBy` with `error` | The store call threw or rejected. Look at this operation's latency and error rate. |
| `transaction` | End-to-end coordinator duration, including checkout, waits, work such as issuer calls, and commit or rollback. An error can occur after a successful write. |
| `token_refreshed` or `token_refresh_failed` | The server SDK reported a refresh result. A successful issuer exchange does not confirm that storage committed. |

One request can produce several observations. Do not sum store and transaction timings or count them as separate failed requests. Correlate them with the app's HTTP status counts and pool metrics. A successful transaction can still return a signed-out result.

## OpenTelemetry example

If your app already uses `@opentelemetry/api`, pass its configured server meter to this helper. Register the meter provider and exporter in your application first; the API alone does not export metrics. Merge these handlers with any existing observers instead of overwriting them.

```ts
import type { Meter } from "@opentelemetry/api";
import type { SigilenOptions } from "@sigilen/nextjs/server";

export function sessionObservers(meter: Meter): Pick<SigilenOptions, "onSessionMetric" | "onEvent"> {
  const duration = meter.createHistogram("sigilen.session.duration", { unit: "s" });
  const refreshes = meter.createCounter("sigilen.session.refreshes");
  return {
    onSessionMetric({ operation, outcome, durationMs }) {
      duration.record(durationMs / 1000, { operation, outcome });
    },
    onEvent({ event }) {
      if (event === "token_refreshed") refreshes.add(1, { outcome: "success" });
      if (event === "token_refresh_failed") refreshes.add(1, { outcome: "error" });
    },
  };
}
```

Spread `...sessionObservers(meter)` into the explicit `createSigilen` options. Keep labels bounded. Do not add raw errors, event codes, cookies, request URLs, subjects, tokens or session IDs. Observers execute inline and may run while a row is locked. Record locally; let the exporter batch network I/O outside the callback. Throws and rejected observer promises are ignored. Monitor export failures separately. Never rely on observers for authorization or durable audit delivery.

## Alerts and recovery drill

1. Graph histogram counts by operation and outcome, p95 transaction duration, refresh failures and the pool's waiting count alongside protected-route `503` rates. Keep `miss` separate from `error`.
2. Start with an alert for sustained transaction errors and elevated `503` rates, not a single miss. For example, investigate above 1% transaction failures with at least 100 transactions over five minutes. Tune this to traffic and the service objective. Monitor standalone `set` and `deleteBy` failures separately; callback and back-channel operations may not have a transaction.
3. In a disposable environment, verify a successful read, a controlled store failure and recovery. Expect a failed `get` and failed enclosing transaction on the outage, followed by successes when the store returns. Confirm the alert clears and the queue drains. A missing telemetry stream is not proof of recovery.
4. Follow [pool and incident recovery](Deployment-and-sessions.md) for persistent errors. Do not replay refreshes or mutations.

`pnpm bench:replicas` is a local SQLite reference for protected-read latency, not an alert threshold. Use [deployment checks](Testing-and-upgrades.md) separately to verify the actual proxy and example.
