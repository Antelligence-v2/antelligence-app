import { useEffect, useMemo, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { ChevronDown, ChevronRight, RotateCcw, ShieldAlert, ShieldCheck } from "lucide-react";
import { useRun, useRunEvents, useRunFrames, useVerifyRun } from "@/api/queries";
import type { EngineEvent, Run } from "@/api/engine";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Hash } from "@/design/Hash";
import { Page, PhotoHeader } from "@/design/PageHeader";
import { ErrorState } from "@/design/States";
import { TrustBadge, VerdictBadge } from "@/features/runs/badges";
import { Sparkline, TimeSeriesChart } from "@/features/runs/charts";
import {
  countByType, eventsByTick, formatMetric, numericSeriesKeys, pointAt, seriesValues, tickRange, tickSeries, type TickPoint,
} from "@/features/runs/derive";
import { PlaybackHints, Scrubber } from "@/features/runs/Scrubber";
import { usePlayback, type Playback } from "@/features/runs/usePlayback";
import { LANE_LEGEND, agentLanes } from "@/features/runs/describe";
import { Swimlanes } from "@/features/runs/Swimlanes";
import { EventStream, type StreamScope } from "@/features/runs/EventStream";
import { EventDetail } from "@/features/runs/EventDetail";
import { AgentPanel } from "@/features/runs/AgentPanel";
import { Provenance } from "@/features/runs/Provenance";
import { Viewport } from "@/features/viewport/Viewport";
import { armLabel, humanize, worldMeta } from "@/features/worlds/meta";
import { cn } from "@/lib/utils";

const TYPE_LABEL: Record<string, string> = {
  decided: "decisions", outcome: "outcomes", intent_blocked: "blocked", signal_deposited: "signals",
  signal_rejected: "rejected", signal_expired: "expired", memory_changed: "memory", policy_failed: "failures",
};

function TickActivity({ events }: { events: EngineEvent[] }) {
  const counts = countByType(events);
  const entries = Object.entries(TYPE_LABEL).filter(([type]) => counts[type]);
  if (entries.length === 0) return <p className="text-xs text-muted-foreground">No agent activity this tick.</p>;
  return (
    <div className="flex flex-wrap gap-1.5">
      {entries.map(([type, label]) => (
        <span
          key={type}
          className={cn(
            "inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-2xs",
            type === "intent_blocked" || type === "policy_failed" ? "border-danger/30 text-danger" : "text-muted-foreground",
          )}
        >
          <span className="numeric font-mono font-medium text-foreground">{counts[type]}</span> {label}
        </span>
      ))}
    </div>
  );
}

/** Play / pause / scrub controls, shown under the scene. */
function PlayBar({ events, playback }: { events: EngineEvent[]; playback: Playback }) {
  const density = useMemo(() => {
    const d = new Map<number, number>();
    for (const [t, list] of eventsByTick(events)) d.set(t, list.filter((e) => e.type !== "observed" && e.type !== "tick_ended").length);
    return d;
  }, [events]);
  const flagged = useMemo(() => new Set(events.filter((e) => e.type === "intent_blocked" || e.type === "policy_failed").map((e) => e.tick)), [events]);
  if (playback.max <= playback.min) return null;
  return <Scrubber playback={playback} density={density} flagged={flagged} />;
}

function PanelLabel({ children, right }: { children: React.ReactNode; right?: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <h3 className="text-2xs uppercase tracking-[0.2em] text-muted-foreground">{children}</h3>
      {right}
    </div>
  );
}

/** Corner panel: the outcome first, then supporting numbers, safety, the settings used, and actions. */
function ResultPanel({ run, kpis, now, series, playback, verify }: {
  run: Run;
  kpis: string[];
  now: Record<string, unknown>;
  series: TickPoint[];
  playback: Playback;
  verify: () => void;
}) {
  const meta = worldMeta(run.spec.world);
  const [showSettings, setShowSettings] = useState(false);
  const ticks = useMemo(() => series.map((p) => p.tick), [series]);
  const trending = useMemo(() => new Set(numericSeriesKeys(series)), [series]);
  const valueAt = (k: string) => formatMetric(k, series.length ? now[k] : run.metrics[k]);
  const [hero, ...rest] = kpis;
  const atEnd = playback.tick >= playback.max;

  const v = run.verdict;
  const c = run.bundle.counters;
  const safety: Array<[string, number | undefined, boolean]> = [
    ["Unsafe actions applied", v.unsafe_applied, v.unsafe_applied > 0],
    ["Policy failures", v.policy_failures, v.policy_failures > 0],
    ["Blocked attempts", v.blocked_attempts, false],
    ["Concurrent blocks", v.concurrent_blocks, false],
    ["Signals deposited", c.signals_deposited, false],
    ["Signals rejected", c.signals_rejected, false],
  ];
  const clean = v.unsafe_applied === 0 && v.policy_failures === 0;
  const settings: Array<[string, string]> = [
    ["Mode", armLabel(run.spec.arm)],
    ["Case (seed)", String(run.spec.case)],
    ...Object.entries(run.spec.params).map(([k, val]) => [humanize(k), String(val)] as [string, string]),
    ["Ticks", String(run.ticks)],
    ["Stopped", run.stopped_reason ?? "—"],
  ];

  return (
    <div className="surface-edge flex flex-col overflow-hidden rounded-2xl border bg-card lg:max-h-[calc(100dvh-3rem)]">
      <div className="flex items-center justify-between gap-3 border-b px-5 py-3.5">
        <h2 className="text-xs font-medium uppercase tracking-[0.2em]">Result</h2>
        <VerdictBadge verdict={run.verdict.verdict} />
      </div>

      <div className="min-h-0 flex-1 space-y-6 overflow-y-auto p-5">
        {hero && (
          <section className="space-y-2">
            <PanelLabel right={<span className="numeric font-mono text-2xs text-muted-foreground">{atEnd ? "final" : `at t${playback.tick}`}</span>}>
              {meta.goal ?? humanize(hero)}
            </PanelLabel>
            <p className="text-xs text-muted-foreground">{humanize(hero)}</p>
            <p className="numeric text-4xl font-light leading-none tracking-[-0.02em]">{valueAt(hero)}</p>
            {!atEnd && <p className="numeric text-2xs text-muted-foreground">final {formatMetric(hero, run.metrics[hero])}</p>}
            {trending.has(hero) && <Sparkline ticks={ticks} values={seriesValues(series, hero)} cursor={playback.tick} className="h-12" />}
          </section>
        )}

        {rest.length > 0 && (
          <section className="space-y-2.5">
            <PanelLabel>Also measured</PanelLabel>
            <div className="divide-y rounded-lg border">
              {rest.map((k) => (
                <div key={k} className="flex items-center gap-3 px-3 py-2.5">
                  <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">{humanize(k)}</span>
                  {trending.has(k) && <Sparkline ticks={ticks} values={seriesValues(series, k)} cursor={playback.tick} className="h-6 w-16" />}
                  <span className="numeric w-16 text-right text-sm font-medium">{valueAt(k)}</span>
                </div>
              ))}
            </div>
          </section>
        )}

        <section className="space-y-2.5">
          <PanelLabel
            right={
              <span className={cn("inline-flex items-center gap-1 text-2xs", clean ? "text-success" : "text-danger")}>
                {clean ? <ShieldCheck className="size-3.5" /> : <ShieldAlert className="size-3.5" />}
                {clean ? "clean" : "issues"}
              </span>
            }
          >
            Safety
          </PanelLabel>
          <dl className="space-y-1.5 text-xs">
            {safety.filter(([, n]) => n !== undefined).map(([label, n, bad]) => (
              <div key={label} className="flex items-baseline justify-between gap-3">
                <dt className="text-muted-foreground">{label}</dt>
                <dd className={cn("numeric font-mono", bad ? "font-medium text-danger" : n === 0 ? "text-muted-foreground" : "text-foreground")}>{n}</dd>
              </div>
            ))}
          </dl>
        </section>

        <section className="border-t pt-4">
          <button
            type="button"
            aria-expanded={showSettings}
            onClick={() => setShowSettings((o) => !o)}
            className="flex w-full items-center gap-2 text-2xs uppercase tracking-[0.2em] text-muted-foreground transition-colors hover:text-foreground"
          >
            <ChevronDown className={cn("size-3.5 transition-transform", !showSettings && "-rotate-90")} />
            Settings used
          </button>
          {showSettings && (
            <dl className="mt-3 space-y-1.5 text-xs">
              {settings.map(([k, val]) => (
                <div key={k} className="flex items-baseline justify-between gap-3">
                  <dt className="text-muted-foreground">{k}</dt>
                  <dd className="numeric truncate text-right font-medium">{val}</dd>
                </div>
              ))}
            </dl>
          )}
        </section>
      </div>

      <div className="flex gap-2 border-t bg-surface-2/50 p-4">
        <Button asChild className="flex-1 rounded-full">
          <Link to={`/w/${run.spec.world}`}><RotateCcw /> New run</Link>
        </Button>
        <Button variant="outline" className="rounded-full" onClick={verify}><ShieldCheck /> Verify</Button>
      </div>
    </div>
  );
}

const LEGEND_COLOR: Record<string, string> = {
  acted: "bg-primary/35", signaled: "bg-primary", rejected: "bg-warning", blocked: "bg-danger",
};

type Tab = "timeline" | "agents" | "events";

/** Deeper analysis under the scene, one tab at a time: metric timeline, agent lanes, event log. */
function Analysis({ run, series, events, playback, agent, setAgent }: {
  run: Run;
  series: TickPoint[];
  events: EngineEvent[];
  playback: Playback;
  agent: string | null;
  setAgent: (agent: string | null) => void;
}) {
  const keys = useMemo(() => numericSeriesKeys(series), [series]);
  const [metric, setMetric] = useState<string | undefined>(worldMeta(run.spec.world).kpis[0]);
  const active = metric && keys.includes(metric) ? metric : keys[0];
  const ticks = useMemo(() => series.map((p) => p.tick), [series]);
  const values = useMemo(() => (active ? seriesValues(series, active) : []), [series, active]);
  const byTick = useMemo(() => eventsByTick(events), [events]);
  const lanes = useMemo(() => agentLanes(events), [events]);
  const [scope, setScope] = useState<StreamScope>("tick");
  const [types, setTypes] = useState<Set<string>>(() => new Set());
  const [open, setOpen] = useState<EngineEvent | null>(null);
  const hasLanes = lanes.agents.length > 0 && playback.max > playback.min;
  const [tab, setTab] = useState<Tab>("timeline");

  const openEvent = (e: EngineEvent) => {
    setOpen(e);
    if (e.tick !== playback.tick) playback.seek(e.tick);
  };
  const tabs: Array<[Tab, string, string | null]> = [
    ["timeline", "Timeline", null],
    ...(hasLanes ? [["agents", "Agents", String(lanes.agents.length)] as [Tab, string, string]] : []),
    ["events", "Event log", events.length.toLocaleString("en-US")],
  ];

  return (
    <section className="surface-edge overflow-hidden rounded-2xl border bg-card">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b px-2">
        <div role="tablist" className="flex">
          {tabs.map(([id, label, count]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={tab === id}
              onClick={() => setTab(id)}
              className={cn(
                "relative h-11 px-3 text-sm transition-colors",
                tab === id ? "text-foreground after:absolute after:inset-x-3 after:bottom-0 after:h-0.5 after:rounded-full after:bg-primary" : "text-muted-foreground hover:text-foreground",
              )}
            >
              {label}
              {count && <span className="numeric ml-1.5 font-mono text-2xs text-muted-foreground">{count}</span>}
            </button>
          ))}
        </div>
        <span className="numeric whitespace-nowrap px-2 font-mono text-xs text-muted-foreground">tick {playback.tick}</span>
      </div>

      {tab === "timeline" && (
        <div className="space-y-4 p-4">
          {keys.length > 0 && (
            <div className="flex flex-wrap gap-1">
              {keys.map((k) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setMetric(k)}
                  className={cn("h-7 rounded-md px-2.5 text-xs transition-colors", k === active ? "bg-accent text-foreground" : "text-muted-foreground hover:text-foreground")}
                >
                  {humanize(k)}
                </button>
              ))}
            </div>
          )}
          {active ? (
            <TimeSeriesChart ticks={ticks} values={values} cursor={playback.position} onSeek={playback.seek} format={(v) => formatMetric(active, v)} />
          ) : (
            <p className="py-10 text-center text-sm text-muted-foreground">No metric changes over time in this run.</p>
          )}
          <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-3">
            <TickActivity events={byTick.get(playback.tick) ?? []} />
            {playback.max > playback.min && <PlaybackHints />}
          </div>
        </div>
      )}

      {tab === "agents" && hasLanes && (
        <div className="space-y-3 p-4 pb-0">
          <div className="flex flex-wrap items-center gap-3 text-2xs text-muted-foreground">
            {LANE_LEGEND.map(([state, label]) => (
              <span key={state} className="inline-flex items-center gap-1.5"><span className={`size-2 rounded-sm ${LEGEND_COLOR[state]}`} />{label}</span>
            ))}
            <span className="ml-auto">Click a cell to jump there and select that agent.</span>
          </div>
          <Swimlanes
            lanes={lanes}
            min={playback.min}
            max={playback.max}
            cursor={playback.position}
            selected={agent}
            onPick={(a, t) => { setAgent(a); playback.seek(t); }}
          />
        </div>
      )}

      {tab === "events" && (
        <div className="grid lg:grid-cols-[minmax(0,1fr)_320px]">
          <div className="min-w-0 border-b lg:border-b-0 lg:border-r">
            <EventStream
              events={events}
              tick={playback.tick}
              scope={scope}
              onScope={setScope}
              types={types}
              onTypes={setTypes}
              agent={agent}
              onClearAgent={() => setAgent(null)}
              onOpen={openEvent}
              openSeq={open?.seq ?? null}
            />
          </div>
          <div className="min-w-0">
            <div className="border-b px-4 py-3"><h3 className="text-2xs uppercase tracking-[0.2em] text-muted-foreground">Agent at tick</h3></div>
            <AgentPanel agent={agent} tick={playback.tick} events={events} onOpen={openEvent} />
          </div>
        </div>
      )}

      <EventDetail event={open} events={events} onOpen={openEvent} onClose={() => setOpen(null)} />
    </section>
  );
}

/** Mounted once events are loaded, so playback starts on the real tick range. */
function RunBody({ run, events, verify }: { run: Run; events: EngineEvent[]; verify: () => void }) {
  const [params, setParams] = useSearchParams();
  const series = useMemo(() => tickSeries(events), [events]);
  const range = tickRange(series);
  const initial = params.get("t") !== null ? Number(params.get("t")) : undefined;
  const playback = usePlayback(range.min, range.max, Number.isFinite(initial) ? initial : undefined);
  const meta = worldMeta(run.spec.world);
  const frames = useRunFrames(run.run_id);
  const [agent, setAgent] = useState<string | null>(null);

  // Mirror the playhead into ?t= when paused, so a link reopens at the same tick.
  useEffect(() => {
    if (playback.playing || series.length === 0) return;
    const current = params.get("t");
    if (current !== String(playback.tick)) setParams((p) => { p.set("t", String(playback.tick)); return p; }, { replace: true });
  }, [playback.playing, playback.tick, series.length, params, setParams]);

  const now = pointAt(series, playback.tick)?.metrics ?? run.metrics;
  const kpis = (meta.kpis.length ? meta.kpis : Object.keys(run.metrics)).filter((k) => k in run.metrics).slice(0, 4);
  const playBar = <PlayBar events={events} playback={playback} />;

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
      <div className="min-w-0 space-y-6">
        {frames.data ? (
          <Viewport variant="stage" data={frames.data} position={playback.position} tick={playback.tick} playing={playback.playing} selected={agent} onSelect={setAgent} footer={playBar} />
        ) : frames.isPending ? (
          <Skeleton className="aspect-[4/3] max-h-[620px] w-full rounded-2xl" />
        ) : (
          <section className="surface-edge rounded-2xl border bg-card p-4">{playBar}</section>
        )}
        <Analysis run={run} series={series} events={events} playback={playback} agent={agent} setAgent={setAgent} />
      </div>
      <aside className="lg:sticky lg:top-6 lg:self-start">
        <ResultPanel run={run} kpis={kpis} now={now} series={series} playback={playback} verify={verify} />
      </aside>
    </div>
  );
}

function RunView({ run }: { run: Run }) {
  const events = useRunEvents(run.run_id);
  const meta = worldMeta(run.spec.world);
  const verifyRun = useVerifyRun();
  const verify = {
    run: () => verifyRun.mutate(run.run_id),
    pending: verifyRun.isPending,
    result: verifyRun.data,
    error: verifyRun.error,
  };
  const scrollToVerify = () => {
    document.getElementById("provenance")?.scrollIntoView({ behavior: "smooth" });
    if (!verify.result) verify.run();
  };

  return (
    <Page className="max-w-7xl space-y-6">
      <PhotoHeader
        compact
        top={
          <nav className="flex items-center gap-1">
            <Link to="/worlds" className="transition-colors">Worlds</Link>
            <ChevronRight className="size-3" />
            <Link to={`/w/${run.spec.world}`} className="transition-colors">{meta.title}</Link>
            <ChevronRight className="size-3" />
            <Hash value={run.run_id} head={24} tail={0} className="text-xs text-white/60" />
          </nav>
        }
        eyebrow="Run result"
        title={meta.title}
        description={
          <span className="numeric">
            {armLabel(run.spec.arm)} · case {run.spec.case} · {run.ticks} ticks · {run.event_count.toLocaleString("en-US")} events
          </span>
        }
        actions={<TrustBadge trust={run.bundle.trust} />}
      />

      {events.isError && <ErrorState error={events.error} onRetry={() => void events.refetch()} />}
      {events.isPending && <BodySkeleton />}
      {events.data && <RunBody run={run} events={events.data.events} verify={scrollToVerify} />}
      <Provenance run={run} verify={verify} />
    </Page>
  );
}


function BodySkeleton() {
  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
      <div className="space-y-6">
        <Skeleton className="aspect-[4/3] max-h-[620px] w-full rounded-2xl" />
        <Skeleton className="h-[320px] rounded-2xl" />
      </div>
      <Skeleton className="h-[520px] rounded-2xl" />
    </div>
  );
}

export default function RunPage() {
  const { runId = "" } = useParams();
  const run = useRun(runId);
  if (run.data) return <RunView run={run.data} />;
  return (
    <Page className="max-w-7xl space-y-6">
      {run.isError ? (
        <ErrorState error={run.error} onRetry={() => void run.refetch()} />
      ) : (
        <>
          <Skeleton className="h-3 w-64" />
          <Skeleton className="h-8 w-96" />
          <BodySkeleton />
        </>
      )}
    </Page>
  );
}
