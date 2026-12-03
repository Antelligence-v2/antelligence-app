import { Link } from "react-router-dom";
import { ArrowDown, ArrowRight, ArrowUp, ArrowUpRight } from "lucide-react";
import { useWorlds } from "@/api/queries";
import type { World } from "@/api/engine";
import { Skeleton } from "@/components/ui/skeleton";
import { Page, PhotoHeader } from "@/design/PageHeader";
import { ErrorState } from "@/design/States";
import { hasPreview, humanize, optionLabel, worldMeta } from "@/features/worlds/meta";
import { WorldPreview } from "@/features/worlds/WorldPreview";
import { PRIMARY_NAV } from "@/shell/nav";

function Metric({ world }: { world: World }) {
  const Direction = world.lower_is_better ? ArrowDown : ArrowUp;
  return (
    <span className="inline-flex items-center gap-1">
      <Direction className="size-3 text-primary" aria-label={world.lower_is_better ? "lower is better" : "higher is better"} />
      {worldMeta(world.name).goal ?? world.metric_label ?? humanize(world.primary_metric)}
    </span>
  );
}

function FeaturedCard({ world }: { world: World }) {
  const meta = worldMeta(world.name);
  const agents = world.options?.agent_type?.allowed.map(optionLabel) ?? [];
  return (
    <Link
      to={`/w/${world.name}`}
      className="surface-edge group relative flex flex-col overflow-hidden rounded-2xl border bg-card transition-[border-color,transform] duration-base ease-out-expo hover:-translate-y-0.5 hover:border-primary/40"
    >
      <div className="relative aspect-[16/9] overflow-hidden">
        <WorldPreview world={world.name} />
        <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/80 via-black/10 to-transparent" />
        <div className="absolute inset-x-5 bottom-4 flex items-end justify-between gap-3 text-white">
          <h2 className="flex items-center gap-2.5 text-xl font-light uppercase tracking-[0.16em]">
            <meta.icon className="size-4 text-white/70" />
            {meta.title}
          </h2>
          <span className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border border-white/25 bg-white/10 px-3.5 text-xs font-medium backdrop-blur transition-colors group-hover:bg-primary group-hover:text-primary-foreground group-hover:border-transparent">
            Launch <ArrowRight className="size-3.5" />
          </span>
        </div>
      </div>
      <div className="flex flex-1 flex-col gap-4 p-5">
        <p className="text-sm leading-relaxed text-muted-foreground">{meta.tagline || world.description}</p>
        <dl className="mt-auto grid grid-cols-3 gap-3 border-t pt-4 text-xs">
          <div className="space-y-1">
            <dt className="text-2xs uppercase tracking-[0.14em] text-muted-foreground">Goal</dt>
            <dd className="font-medium leading-snug"><Metric world={world} /></dd>
          </div>
          <div className="space-y-1">
            <dt className="text-2xs uppercase tracking-[0.14em] text-muted-foreground">Modes</dt>
            <dd className="numeric font-medium">{world.arms.length}</dd>
          </div>
          <div className="space-y-1">
            <dt className="text-2xs uppercase tracking-[0.14em] text-muted-foreground">Agents</dt>
            <dd className="font-medium leading-snug">{agents.length ? agents.join(" · ") : "Rule-based"}</dd>
          </div>
        </dl>
      </div>
    </Link>
  );
}

function BenchmarkRow({ world }: { world: World }) {
  const meta = worldMeta(world.name);
  return (
    <Link
      to={`/w/${world.name}`}
      className="surface-edge group flex items-center gap-4 rounded-xl border bg-card px-5 py-4 transition-colors hover:border-foreground/15 hover:bg-surface-2"
    >
      <span className="flex size-9 shrink-0 items-center justify-center rounded-lg border bg-background/40">
        <meta.icon className="size-4 text-muted-foreground transition-colors group-hover:text-primary" />
      </span>
      <div className="min-w-0 flex-1 space-y-0.5">
        <p className="text-sm font-medium">{meta.title}</p>
        <p className="truncate text-xs text-muted-foreground">{meta.tagline || world.description}</p>
      </div>
      <span className="hidden text-xs text-muted-foreground sm:block"><Metric world={world} /></span>
      <ArrowRight className="size-4 text-muted-foreground transition-transform group-hover:translate-x-0.5 group-hover:text-foreground" />
    </Link>
  );
}

function SectionLabel({ children }: { children: React.ReactNode }) {
  return <h2 className="text-2xs uppercase tracking-[0.24em] text-muted-foreground">{children}</h2>;
}

export default function Worlds() {
  const worlds = useWorlds();
  const research = PRIMARY_NAV.find((item) => item.to === "/research");
  const featured = worlds.data?.filter((w) => hasPreview(w.name)) ?? [];
  const benchmarks = worlds.data?.filter((w) => !hasPreview(w.name)) ?? [];

  return (
    <Page>
      <PhotoHeader
        compact
        eyebrow="Antelligence engine"
        title="Worlds"
        description="Pick a world, choose how the agents think, and launch. Every run is seeded, verified and replayable."
      />

      {worlds.isError ? (
        <ErrorState error={worlds.error} onRetry={() => void worlds.refetch()} />
      ) : worlds.isPending ? (
        <div className="grid gap-5 md:grid-cols-2">
          {Array.from({ length: 2 }, (_, i) => (
            <div key={i} className="overflow-hidden rounded-2xl border bg-card">
              <Skeleton className="aspect-[16/9] w-full rounded-none" />
              <div className="space-y-3 p-5">
                <Skeleton className="h-3 w-full" />
                <Skeleton className="h-3 w-3/5" />
              </div>
            </div>
          ))}
        </div>
      ) : (
        <>
          <section className="space-y-3">
            <SectionLabel>Simulations</SectionLabel>
            <div className="grid gap-5 md:grid-cols-2">
              {featured.map((world) => <FeaturedCard key={world.name} world={world} />)}
            </div>
          </section>
          {benchmarks.length > 0 && (
            <section className="space-y-3">
              <SectionLabel>Research benchmarks</SectionLabel>
              <div className="grid gap-3 md:grid-cols-2">
                {benchmarks.map((world) => <BenchmarkRow key={world.name} world={world} />)}
              </div>
            </section>
          )}
        </>
      )}

      {research && (
        <Link
          to={research.to}
          className="group flex items-center gap-3 rounded-xl border border-dashed px-5 py-4 text-sm transition-colors hover:border-foreground/20 hover:bg-card"
        >
          <research.icon className="size-4 text-muted-foreground group-hover:text-primary" />
          <span className="font-medium">{research.label}</span>
          <span className="text-muted-foreground">{research.description}</span>
          <ArrowUpRight className="ml-auto size-3.5 text-muted-foreground" />
        </Link>
      )}
    </Page>
  );
}
