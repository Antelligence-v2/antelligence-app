import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { ArrowDown, ArrowLeft, ArrowUp, ChevronDown, Dices, Loader2, Play, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { useRunJob, useWorlds } from "@/api/queries";
import type { ParamValue, World, WorldOption } from "@/api/engine";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Kbd } from "@/design/Kbd";
import { Page, PhotoHeader } from "@/design/PageHeader";
import { EmptyState, ErrorState } from "@/design/States";
import { armLabel, hasPreview, humanize, optionLabel, selectsLlm, worldMeta } from "@/features/worlds/meta";
import { ParamField } from "@/features/worlds/ParamField";
import { WorldPreview } from "@/features/worlds/WorldPreview";
import { SceneCanvas } from "@/features/viewport/Viewport";
import { cn } from "@/lib/utils";

const MAX_CASE = 2 ** 31 - 1;
/** The one option shown up front; every other option lives under Advanced. */
const PRIMARY_OPTION = "agent_type";

function Group({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <section className="space-y-2">
      <div className="flex items-baseline justify-between gap-3">
        <h3 className="text-2xs uppercase tracking-[0.2em] text-muted-foreground">{label}</h3>
        {hint && <p className="text-2xs text-muted-foreground">{hint}</p>}
      </div>
      {children}
    </section>
  );
}

function Segmented({ label, values, value, onChange, format, name }: {
  label: string;
  values: string[];
  value: string;
  onChange: (v: string) => void;
  format: (v: string) => string;
  name?: string;
}) {
  return (
    <div role="radiogroup" aria-label={label} className="flex flex-wrap gap-1 rounded-lg border bg-background/40 p-1">
      {values.map((v) => (
        <button
          key={v}
          type="button"
          role="radio"
          aria-checked={v === value}
          data-option={name}
          onClick={() => onChange(v)}
          className={cn(
            "h-7 flex-1 whitespace-nowrap rounded-md px-2.5 text-xs font-medium transition-colors",
            v === value ? "bg-primary/15 text-foreground ring-1 ring-primary/40" : "text-muted-foreground hover:bg-surface-2 hover:text-foreground",
          )}
        >
          {format(v)}
        </button>
      ))}
    </div>
  );
}

function OptionField({ name, option, value, onChange }: { name: string; option: WorldOption; value: string; onChange: (v: string) => void }) {
  return (
    <div className="space-y-1.5">
      <p className="text-xs">{option.label}</p>
      <Segmented label={option.label} name={name} values={option.allowed} value={value} onChange={onChange} format={optionLabel} />
    </div>
  );
}

function Launcher({ world }: { world: World }) {
  const navigate = useNavigate();
  const runJob = useRunJob();
  const meta = worldMeta(world.name);
  const defaults = useMemo(() => Object.fromEntries(Object.entries(world.params).map(([k, b]) => [k, b.default])), [world]);
  // Like the original simulators' pages: LLM-driven agents by default whenever the backend has a key.
  const optionDefaults = useMemo(() => Object.fromEntries(Object.entries(world.options ?? {}).map(([k, o]) => [
    k, k === "agent_type" && world.llm?.available && o.allowed.includes("LLM-Powered") ? "LLM-Powered" : o.default,
  ])), [world]);
  const [arm, setArm] = useState(world.baseline);
  const [caseId, setCaseId] = useState(world.default_cases[0] ?? 1);
  const [params, setParams] = useState<Record<string, number>>(defaults);
  const [options, setOptions] = useState<Record<string, string>>(optionDefaults);
  const [model, setModel] = useState(world.llm?.default_model ?? "");
  const [advanced, setAdvanced] = useState(false);
  // Predator brains only matter when there are predators (the engine ignores them otherwise).
  const effective = params.n_predators === 0 ? Object.fromEntries(Object.entries(options).filter(([k]) => k !== "predator_type")) : options;
  const usesLlm = !!world.llm && selectsLlm(effective);
  const pending = runJob.running;

  const allParams = Object.keys(world.params);
  const keyParams = meta.keyParams?.filter((k) => k in world.params) ?? allParams;
  const moreParams = allParams.filter((k) => !keyParams.includes(k));
  const primaryOption = world.options?.[PRIMARY_OPTION];
  const moreOptions = Object.entries(world.options ?? {}).filter(([k]) => k !== PRIMARY_OPTION && (k !== "predator_type" || params.n_predators !== 0));
  const changedAdvanced = moreParams.filter((k) => params[k] !== defaults[k]).length
    + moreOptions.filter(([k]) => options[k] !== optionDefaults[k]).length
    + (caseId !== (world.default_cases[0] ?? 1) ? 1 : 0);

  const launch = async () => {
    if (pending) return;
    const body: Record<string, ParamValue> = { ...params, ...effective, ...(usesLlm ? { model: model.trim() } : {}) };
    const runId = await runJob.start({ world: world.name, arm, case: caseId, params: body });
    if (runId) {
      toast.success("Run complete", { description: `${meta.title} · ${armLabel(arm)} · case ${caseId}` });
      navigate(`/runs/${encodeURIComponent(runId)}`);
    }
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
        e.preventDefault();
        void launch();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const job = runJob.job;
  const progress = job?.max_ticks ? Math.min(1, job.tick / job.max_ticks) : 0;
  const preview = runJob.live;
  const live = pending && preview && preview.frames.length > 0;
  const Direction = world.lower_is_better ? ArrowDown : ArrowUp;
  const brains = primaryOption ? optionLabel(options[PRIMARY_OPTION]) : "Rule-based";

  const chips: string[] = [
    armLabel(arm),
    usesLlm ? `${brains} · ${model || "no model"}` : brains,
    ...keyParams.map((k) => `${params[k]} ${(world.param_labels?.[k] ?? humanize(k)).toLowerCase()}`),
    `case ${caseId}`,
  ];

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
      {/* Main column: the world itself, then what the chosen setup means. */}
      <section className="min-w-0 space-y-4">
        <div className="surface-edge relative overflow-hidden rounded-2xl border bg-[#0a0e0b]">
          <div className="relative aspect-[16/10] max-h-[620px] w-full">
            {live ? (
              <div className="absolute inset-0 flex items-center justify-center p-3">
                <div className="aspect-square h-full max-w-full">
                  <SceneCanvas data={preview} position={preview.frames[preview.frames.length - 1].tick} layer={(preview.scene.kind as string) === "tumor" ? "drug" : "trail"} selected={null} onSelect={() => {}} />
                </div>
              </div>
            ) : hasPreview(world.name) ? (
              <WorldPreview world={world.name} className={cn("transition-opacity duration-500", pending && "opacity-40")} />
            ) : (
              <div className="absolute inset-0 bg-[radial-gradient(circle_at_50%_40%,hsl(var(--primary)/0.12),transparent_60%)]" />
            )}
          </div>
          <div className="pointer-events-none absolute inset-x-0 top-0 flex items-center justify-between gap-3 px-4 py-3 text-2xs uppercase tracking-[0.2em] text-white/60">
            <span className="flex items-center gap-2">
              <span className={cn("size-1.5 rounded-full", live ? "animate-pulse bg-danger" : pending ? "animate-pulse bg-warning" : "bg-white/40")} />
              {live ? `Live · tick ${job?.tick ?? 0}` : pending ? (job?.status === "queued" ? "Queued" : "Starting…") : "Preview"}
            </span>
            {!pending && <span className="hidden normal-case tracking-normal text-white/40 sm:block">Illustration — launch to run the real simulation</span>}
          </div>
          {pending && job?.max_ticks ? (
            <div className="absolute inset-x-0 bottom-0 h-1 bg-white/10">
              <div className="h-full bg-primary transition-[width] duration-300" style={{ width: `${progress * 100}%` }} />
            </div>
          ) : null}
        </div>

        <div className="grid gap-4 md:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
          <div className="surface-edge space-y-3 rounded-xl border bg-card p-5">
            <h2 className="text-2xs uppercase tracking-[0.2em] text-muted-foreground">This run</h2>
            <p className="text-sm font-medium">{armLabel(arm)}{arm === world.baseline && <span className="ml-2 rounded bg-surface-3 px-1.5 py-0.5 text-2xs font-normal text-muted-foreground">baseline</span>}</p>
            {world.arm_descriptions?.[arm] && <p className="text-sm leading-relaxed text-muted-foreground">{world.arm_descriptions[arm]}</p>}
            <div className="flex flex-wrap gap-1.5 pt-1">
              {chips.map((c) => (
                <span key={c} className="numeric rounded-md border bg-background/40 px-2 py-0.5 text-2xs text-muted-foreground">{c}</span>
              ))}
            </div>
          </div>
          <div className="surface-edge space-y-3 rounded-xl border bg-card p-5">
            <h2 className="text-2xs uppercase tracking-[0.2em] text-muted-foreground">How it's scored</h2>
            <p className="flex items-center gap-1.5 text-sm font-medium">
              <Direction className="size-3.5 text-primary" />
              {meta.goal ?? world.metric_label ?? humanize(world.primary_metric)}
            </p>
            <p className="text-xs leading-relaxed text-muted-foreground">
              Measured as {world.metric_label ?? humanize(world.primary_metric)} ({world.lower_is_better ? "lower" : "higher"} is better). Same case + mode + settings always replays the same run.
            </p>
          </div>
        </div>
        <p className="px-1 text-xs leading-relaxed text-muted-foreground">{world.description}</p>
      </section>

      {/* Corner panel: the few choices that matter, the rest under Advanced, launch at the bottom. */}
      <aside className="lg:sticky lg:top-6 lg:self-start">
        <div className="surface-edge flex flex-col overflow-hidden rounded-2xl border bg-card lg:max-h-[calc(100dvh-3rem)]">
          <div className="flex items-center justify-between border-b px-5 py-3.5">
            <h2 className="text-xs font-medium uppercase tracking-[0.2em]">Setup</h2>
            <button
              type="button"
              className="text-2xs text-muted-foreground transition-colors hover:text-foreground disabled:opacity-40"
              disabled={pending}
              onClick={() => { setArm(world.baseline); setParams(defaults); setOptions(optionDefaults); setCaseId(world.default_cases[0] ?? 1); }}
            >
              Reset
            </button>
          </div>

          <div className="min-h-0 flex-1 space-y-5 overflow-y-auto p-5">
            <Group label="Mode">
              <Segmented label="Mode" values={world.arms} value={arm} onChange={setArm} format={armLabel} />
              {world.name === "ant_colony" && arm === "queen" && usesLlm && (
                <p className="text-2xs leading-relaxed text-muted-foreground">With a Queen, ants follow her first and rarely ask the model. Pick “No queen” to see the model drive the ants.</p>
              )}
            </Group>

            {primaryOption && (
              <Group label={primaryOption.label}>
                <Segmented label={primaryOption.label} name={PRIMARY_OPTION} values={primaryOption.allowed} value={options[PRIMARY_OPTION]} onChange={(v) => setOptions((o) => ({ ...o, [PRIMARY_OPTION]: v }))} format={optionLabel} />
              </Group>
            )}

            {usesLlm && (
              <div className="space-y-1.5 rounded-lg border border-primary/20 bg-primary/[0.04] p-3">
                <label htmlFor="llm-model" className="flex items-center gap-1.5 text-xs"><Sparkles className="size-3.5 text-primary" />Model (via LiteLLM)</label>
                <input
                  id="llm-model"
                  value={model}
                  onChange={(e) => setModel(e.target.value)}
                  spellCheck={false}
                  className="h-7 w-full rounded-md border bg-background/60 px-2 font-mono text-xs outline-none transition-colors focus:border-ring"
                />
                {world.llm && !world.llm.available ? (
                  <p className="text-2xs text-danger">The backend has no IO_SECRET_KEY (or LITELLM_API_KEY), so LLM runs will be refused.</p>
                ) : (
                  <p className="text-2xs text-muted-foreground">LLM runs take minutes; you can watch them live.</p>
                )}
              </div>
            )}

            {keyParams.length > 0 && (
              <Group label="Size">
                <div className="space-y-4">
                  {keyParams.map((name) => (
                    <ParamField compact key={name} name={name} label={world.param_labels?.[name]} bounds={world.params[name]} value={params[name]} onChange={(v) => setParams((p) => ({ ...p, [name]: v }))} />
                  ))}
                </div>
              </Group>
            )}

            <div className="border-t pt-4">
              <button
                type="button"
                aria-expanded={advanced}
                onClick={() => setAdvanced((a) => !a)}
                className="flex w-full items-center gap-2 text-2xs uppercase tracking-[0.2em] text-muted-foreground transition-colors hover:text-foreground"
              >
                <ChevronDown className={cn("size-3.5 transition-transform", !advanced && "-rotate-90")} />
                Advanced
                {changedAdvanced > 0 && <span className="numeric rounded-full bg-primary/15 px-1.5 py-px font-mono normal-case tracking-normal text-primary">{changedAdvanced} changed</span>}
              </button>
              {advanced && (
                <div className="mt-4 space-y-5">
                  {moreOptions.length > 0 && (
                    <div className="space-y-4">
                      {moreOptions.map(([name, option]) => (
                        <OptionField key={name} name={name} option={option} value={options[name]} onChange={(v) => setOptions((o) => ({ ...o, [name]: v }))} />
                      ))}
                    </div>
                  )}
                  {moreParams.length > 0 && (
                    <div className="space-y-4">
                      {moreParams.map((name) => (
                        <ParamField compact key={name} name={name} label={world.param_labels?.[name]} bounds={world.params[name]} value={params[name]} onChange={(v) => setParams((p) => ({ ...p, [name]: v }))} />
                      ))}
                    </div>
                  )}
                  <Group label="Case (seed)" hint="Same seed → same run">
                    <div className="flex flex-wrap items-center gap-1">
                      {world.default_cases.slice(0, 10).map((c) => (
                        <button
                          key={c}
                          type="button"
                          onClick={() => setCaseId(c)}
                          className={cn(
                            "numeric h-7 min-w-8 rounded-md border px-1.5 font-mono text-xs transition-colors",
                            c === caseId ? "border-primary/60 bg-primary/10 text-foreground" : "text-muted-foreground hover:border-foreground/20 hover:text-foreground",
                          )}
                        >
                          {c}
                        </button>
                      ))}
                    </div>
                    <div className="flex items-center gap-1.5">
                      <input
                        aria-label="Custom case"
                        inputMode="numeric"
                        value={caseId}
                        onChange={(e) => {
                          const n = Number(e.target.value.replace(/\D/g, ""));
                          if (Number.isFinite(n)) setCaseId(Math.min(MAX_CASE, n));
                        }}
                        className="numeric h-7 flex-1 rounded-md border bg-transparent px-2 font-mono text-xs outline-none focus:border-ring"
                      />
                      <Button variant="ghost" size="icon-sm" aria-label="Random case" onClick={() => setCaseId(Math.floor(Math.random() * 100_000))}>
                        <Dices />
                      </Button>
                    </div>
                  </Group>
                </div>
              )}
            </div>
          </div>

          <div className="relative space-y-2 border-t bg-surface-2/50 p-4">
            {pending && <div className="absolute inset-x-0 top-0 h-px animate-shimmer bg-[linear-gradient(90deg,transparent,hsl(var(--primary)),transparent)] bg-[length:200%_100%]" />}
            {runJob.error && <ErrorState error={runJob.error} />}
            <Button className="w-full rounded-full" onClick={() => void launch()} disabled={pending || (usesLlm && !model.trim())}>
              {pending ? <Loader2 className="animate-spin" /> : <Play />}
              {pending ? (job?.status === "queued" ? "Queued…" : `Running… t${job?.tick ?? 0}${job?.max_ticks ? ` / ${job.max_ticks}` : ""}`) : "Launch run"}
              {!pending && <Kbd className="ml-auto border-primary-foreground/20 bg-primary-foreground/10 text-primary-foreground/80">⌘↵</Kbd>}
            </Button>
            <p className="text-center text-2xs text-muted-foreground">
              {usesLlm ? "Calls your LiteLLM proxy · replays use the response cache" : "Deterministic · research model, not clinical"}
            </p>
          </div>
        </div>
      </aside>
    </div>
  );
}

export default function WorldLaunch() {
  const { world: name = "" } = useParams();
  const worlds = useWorlds();
  const world = worlds.data?.find((w) => w.name === name);
  const meta = worldMeta(name);

  return (
    <Page className="max-w-7xl">
      <PhotoHeader
        compact
        top={<Link to="/worlds" className="inline-flex items-center gap-1.5 transition-colors"><ArrowLeft className="size-3.5" /> Worlds</Link>}
        eyebrow="New run"
        title={meta.title}
        description={meta.tagline || world?.description || (worlds.isPending ? <Skeleton className="h-4 w-80 bg-white/15" /> : undefined)}
      />
      {worlds.isError && <ErrorState error={worlds.error} onRetry={() => void worlds.refetch()} />}
      {worlds.isPending && <Skeleton className="h-96 w-full" />}
      {worlds.isSuccess && !world && (
        <EmptyState title={`No world named “${name}”`}>
          Available: {worlds.data.map((w) => w.name).join(", ")}.
        </EmptyState>
      )}
      {world && <Launcher key={world.name} world={world} />}
    </Page>
  );
}
