// Langfuse tracing over OpenTelemetry (Langfuse JS SDK v6: @langfuse/tracing + @langfuse/otel). The legacy
// `langfuse` package used POST /api/public/ingestion, which Langfuse Cloud removed for traces on 16 Nov 2026 (it
// answered 410); spans now go to <host>/api/public/otel/v1/traces.
//
// Env (server only, set in Vercel): LANGFUSE_PUBLIC_KEY + LANGFUSE_SECRET_KEY turn it on; LANGFUSE_HOST (or
// LANGFUSE_BASE_URL / the old LANGFUSE_BASEURL) picks the region, default https://cloud.langfuse.com. Keys are only
// ever put in the export's auth header — never logged, never in an error shown to HR (maskTracingReason).
//
// What is sent is built from the SAME stored ai_calls rows (already masked: emails, phones, ID numbers; helpdesk
// questions anonymised; a role, never a person id) — see langfuseEvents() in src/lib/langfuseTrace.ts — and masked
// once more by the span processor. A private tracer provider (not the global one), so nothing else in the app is
// traced. Serverless: every send ends with forceFlush(), and runs inside the audit flush, which runs inside Next's
// after() (waitUntil on Vercel) — so spans aren't lost when the function ends.
//
// Status: "on" only when the LAST export succeeded; "error" with the masked reason when it failed. Stored in
// ai_cache (id status:langfuse) so every serverless instance shows the same answer.
import "server-only";
import type { ExportResult } from "@opentelemetry/core";
import { OTLPTraceExporter } from "@opentelemetry/exporter-trace-otlp-http";
import { BasicTracerProvider, type ReadableSpan, type SpanExporter } from "@opentelemetry/sdk-trace-base";
import { LangfuseSpanProcessor } from "@langfuse/otel";
import { setLangfuseTracerProvider, startObservation } from "@langfuse/tracing";
import { maskPii } from "@/lib/aiAudit";
import { maskTracingReason, type LangfuseObservation, type TracingStatus } from "@/lib/langfuseTrace";
import type { Store } from "./store";

export const LANGFUSE_DEFAULT_HOST = "https://cloud.langfuse.com";
export const langfuseHost = () =>
  (process.env.LANGFUSE_HOST?.trim() || process.env.LANGFUSE_BASE_URL?.trim() || process.env.LANGFUSE_BASEURL?.trim() || LANGFUSE_DEFAULT_HOST).replace(/\/+$/, "");
/** Is Langfuse configured? (Both keys present; never exposes them.) */
export const langfuseEnabled = () => !!(process.env.LANGFUSE_PUBLIC_KEY?.trim() && process.env.LANGFUSE_SECRET_KEY?.trim());

/** Where observations go. send() resolves with the export's result (it never throws). */
export interface TraceSink {
  send(observations: LangfuseObservation[]): Promise<{ ok: boolean; reason: string | null }>;
}

// ------------------------------------------------------------------ the OpenTelemetry sink
/** Wraps the OTLP exporter to remember how the last export went (the SDK itself only logs it). */
class RecordingExporter implements SpanExporter {
  last: { ok: boolean; reason: string | null } | null = null;
  constructor(private readonly delegate: SpanExporter) {}
  export(spans: ReadableSpan[], done: (r: ExportResult) => void) {
    this.delegate.export(spans, (r) => {
      // ExportResultCode.SUCCESS = 0
      this.last = r.code === 0 ? { ok: true, reason: null } : { ok: false, reason: maskTracingReason(r.error?.message || "export failed") };
      done(r);
    });
  }
  forceFlush() {
    return this.delegate.forceFlush?.() ?? Promise.resolve();
  }
  shutdown() {
    return this.delegate.shutdown();
  }
}

/** A string attribute for OTel (Langfuse reads langfuse.trace.metadata.<key> as metadata). */
const str = (v: unknown) => (typeof v === "string" ? v : JSON.stringify(v ?? null));

function otelSink(): TraceSink | null {
  const publicKey = process.env.LANGFUSE_PUBLIC_KEY?.trim();
  const secretKey = process.env.LANGFUSE_SECRET_KEY?.trim();
  if (!publicKey || !secretKey) return null;
  const baseUrl = langfuseHost();
  const recorder = new RecordingExporter(
    new OTLPTraceExporter({
      url: `${baseUrl}/api/public/otel/v1/traces`,
      // The same headers the SDK's default exporter sends (Basic public:secret; ingestion v4 = real-time).
      headers: {
        Authorization: `Basic ${Buffer.from(`${publicKey}:${secretKey}`).toString("base64")}`,
        "x-langfuse-sdk-name": "javascript",
        "x-langfuse-public-key": publicKey,
        "x-langfuse-ingestion-version": "4",
      },
      timeoutMillis: 10_000,
    }),
  );
  const processor = new LangfuseSpanProcessor({
    exporter: recorder,
    publicKey,
    secretKey,
    baseUrl,
    mediaUploadEnabled: false,
    // Belt and braces: previews are masked before they're stored; mask again on the way out.
    mask: ({ data }) => (typeof data === "string" ? maskPii(data) : data),
  });
  const provider = new BasicTracerProvider({ spanProcessors: [processor] });
  setLangfuseTracerProvider(provider); // private provider — not registered as the global one
  return {
    async send(observations) {
      recorder.last = null;
      const made = new Map<string, ReturnType<typeof startObservation>>();
      for (const o of observations) {
        const parent = o.parentId ? made.get(o.parentId) : undefined;
        const obs = startObservation(o.name, o.attributes as never, {
          asType: o.asType,
          startTime: o.startTime,
          ...(parent ? { parentSpanContext: parent.otelSpan.spanContext() } : {}),
        } as never) as ReturnType<typeof startObservation>;
        if (o.trace) {
          obs.otelSpan.setAttribute("langfuse.trace.name", o.trace.name);
          obs.otelSpan.setAttribute("langfuse.trace.tags", o.trace.tags);
          for (const [k, v] of Object.entries(o.trace.metadata)) obs.otelSpan.setAttribute(`langfuse.trace.metadata.${k}`, str(v));
        }
        made.set(o.id, obs);
      }
      // End children before parents, each at its own recorded end time.
      for (const o of [...observations].reverse()) made.get(o.id)?.end(o.endTime);
      try {
        await processor.forceFlush();
      } catch (e) {
        if (!recorder.last) recorder.last = { ok: false, reason: maskTracingReason((e as Error).message || "export failed") };
      }
      return recorder.last ?? { ok: false, reason: "no export happened (nothing was sent)" };
    },
  };
}

let sink: TraceSink | null | undefined;
function traceSink(): TraceSink | null {
  if (sink === undefined) sink = otelSink();
  return sink;
}
/** Tests only: capture what would go to Langfuse (null = off, undefined = read the env again). */
export function setTraceSinkForTests(s: TraceSink | null | undefined) {
  sink = s;
}

// ------------------------------------------------------------------ status (shared across instances)
const STATUS_ID = "status:langfuse";
async function saveStatus(store: Store, s: TracingStatus) {
  try {
    await store.upsert("ai_cache", { id: STATUS_ID, feature: "tracing_status", value: s, expires_at: null, created_at: s.at ?? new Date().toISOString() });
  } catch (e) {
    console.error("tracing status:", maskTracingReason((e as Error).message));
  }
}
export async function tracingStatus(store: Store): Promise<TracingStatus> {
  const on = sink !== undefined ? sink !== null : langfuseEnabled();
  if (!on) return { state: "off", reason: null, at: null };
  try {
    const row = await store.get<{ value: TracingStatus }>("ai_cache", STATUS_ID);
    if (row?.value?.state === "on" || row?.value?.state === "error") return row.value;
  } catch {
    /* fall through */
  }
  return { state: "pending", reason: null, at: null };
}

/** Send observations (if Langfuse is on), flush, and record how it went. Never throws. */
export async function sendObservations(store: Store, observations: LangfuseObservation[]): Promise<TracingStatus | null> {
  const s = traceSink();
  if (!s || !observations.length) return null;
  let r: { ok: boolean; reason: string | null };
  try {
    r = await s.send(observations);
  } catch (e) {
    r = { ok: false, reason: maskTracingReason((e as Error).message || "export failed") };
  }
  const status: TracingStatus = { state: r.ok ? "on" : "error", reason: r.ok ? null : r.reason, at: new Date().toISOString() };
  if (!r.ok) console.error("langfuse export failed:", status.reason); // masked
  await saveStatus(store, status);
  return status;
}

/** HR's "Send test trace": one fixed span (no person, no data), flushed now; the result becomes the status. */
export async function sendTestTrace(store: Store): Promise<TracingStatus> {
  if (!traceSink()) return { state: "off", reason: "Langfuse keys are not set on the server", at: null };
  const now = new Date();
  const status = await sendObservations(store, [
    {
      id: "tracing-test",
      parentId: null,
      asType: "span",
      name: "Tracing test",
      startTime: now,
      endTime: new Date(now.getTime() + 1),
      attributes: { input: "Test trace from the AI Control Room", output: "ok", metadata: { test: true, actor_role: "hr" } },
      trace: { name: "Tracing test", tags: ["test"], metadata: { actor_role: "hr" } },
    },
  ]);
  return status ?? { state: "error", reason: "nothing was sent", at: now.toISOString() };
}
