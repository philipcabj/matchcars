import { AgencyCard } from "@/components/AgencyCard";
import { AgencyPromoCard } from "@/components/AgencyPromoCard";
import { AppDownloadCard } from "@/components/AppDownloadCard";
import { FilterBar } from "@/components/FilterBar";
import { VehicleFeed } from "@/components/VehicleFeed";
import { facetPath, resolveFacet, slugify } from "@/lib/facets";
import { getFeaturedAgencies } from "@/lib/agencies";
import { getUsdToArsRate } from "@/lib/pricing-admin";
import { logSearchEvent } from "@/lib/search-analytics";
import { getFeaturedVehicles, getFilterOptions, getPopularBrands, listVehicles, VehicleFilters } from "@/lib/vehicles";
import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";

type SearchParams = Record<string, string | string[] | undefined>;

function asString(v: string | string[] | undefined): string | undefined {
  return typeof v === "string" && v.trim() ? v : undefined;
}

// Cuando el único filtro es la marca, el canonical apunta a la landing bonita
// (/autos/{marca}) para consolidar la señal SEO en una sola URL.
export async function generateMetadata({ searchParams }: { searchParams: Promise<SearchParams> }): Promise<Metadata> {
  const sp = await searchParams;
  const onlyBrand =
    asString(sp.brand) &&
    !asString(sp.q) &&
    !asString(sp.province) &&
    !asString(sp.city) &&
    !asString(sp.fuelType) &&
    !asString(sp.bodyType) &&
    !asString(sp.electric) &&
    !asString(sp.minPrice) &&
    !asString(sp.maxPrice) &&
    !asString(sp.minYear) &&
    !asString(sp.maxYear) &&
    !asString(sp.page);
  let canonical = "/";
  if (onlyBrand) {
    const facet = await resolveFacet([slugify(asString(sp.brand)!)]).catch(() => null);
    if (facet) canonical = facetPath(facet.brand);
  }
  return {
    title: "Autos usados en venta",
    description: "Explorá miles de autos usados de particulares y agencias verificadas en toda Argentina.",
    alternates: { canonical },
  };
}

function asNumber(v: string | string[] | undefined): number | undefined {
  const s = asString(v);
  const n = s ? Number(s) : NaN;
  return Number.isFinite(n) ? n : undefined;
}

function asFlag(v: string | string[] | undefined): boolean {
  return asString(v) === "1";
}

export default async function HomePage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const sp = await searchParams;
  const filters: VehicleFilters = {
    q: asString(sp.q),
    brand: asString(sp.brand),
    province: asString(sp.province),
    city: asString(sp.city),
    fuelType: asString(sp.fuelType),
    bodyType: asString(sp.bodyType),
    electric: asFlag(sp.electric),
    minPrice: asNumber(sp.minPrice),
    maxPrice: asNumber(sp.maxPrice),
    minYear: asNumber(sp.minYear),
    maxYear: asNumber(sp.maxYear),
    financing: asFlag(sp.financing),
    tradeIn: asFlag(sp.tradeIn),
    page: asNumber(sp.page) ?? 1,
  };

  const [{ vehicles, total, page, totalPages }, { brands, provinces, cities }, featuredAgencies, featuredVehicles, popularBrands, usdRate] =
    await Promise.all([
      listVehicles(filters),
      getFilterOptions(),
      getFeaturedAgencies(),
      getFeaturedVehicles(),
      getPopularBrands(),
      getUsdToArsRate(),
    ]);

  // Solo se registra cuando la persona realmente buscó/filtró algo — no en
  // cada visita a la home sin parámetros.
  if (filters.q || filters.brand || filters.province || filters.city || filters.fuelType || filters.bodyType || filters.electric || filters.minPrice || filters.maxPrice || filters.minYear || filters.maxYear || filters.financing || filters.tradeIn) {
    logSearchEvent(filters.q, filters, total);
  }

  const buildPageHref = (targetPage: number) => {
    const params = new URLSearchParams();
    if (filters.q) params.set("q", filters.q);
    if (filters.brand) params.set("brand", filters.brand);
    if (filters.province) params.set("province", filters.province);
    if (filters.city) params.set("city", filters.city);
    if (filters.fuelType) params.set("fuelType", filters.fuelType);
    if (filters.bodyType) params.set("bodyType", filters.bodyType);
    if (filters.electric) params.set("electric", "1");
    if (filters.minPrice) params.set("minPrice", String(filters.minPrice));
    if (filters.maxPrice) params.set("maxPrice", String(filters.maxPrice));
    if (filters.minYear) params.set("minYear", String(filters.minYear));
    if (filters.maxYear) params.set("maxYear", String(filters.maxYear));
    if (filters.financing) params.set("financing", "1");
    if (filters.tradeIn) params.set("tradeIn", "1");
    if (targetPage > 1) params.set("page", String(targetPage));
    const qs = params.toString();
    return qs ? `/?${qs}` : "/";
  };

  const currentFilters = {
    q: filters.q,
    brand: filters.brand,
    province: filters.province,
    city: filters.city,
    fuelType: filters.fuelType,
    bodyType: filters.bodyType,
    electric: filters.electric ? "1" : undefined,
    minPrice: filters.minPrice ? String(filters.minPrice) : undefined,
    maxPrice: filters.maxPrice ? String(filters.maxPrice) : undefined,
    minYear: filters.minYear ? String(filters.minYear) : undefined,
    maxYear: filters.maxYear ? String(filters.maxYear) : undefined,
    financing: filters.financing ? "1" : undefined,
    tradeIn: filters.tradeIn ? "1" : undefined,
  };

  return (
    <div className="mx-auto flex w-full max-w-7xl gap-6 px-6 py-8">
      <div className="flex min-w-0 flex-1 flex-col gap-6">
        <p className="text-sm text-muted-foreground">Autos usados de particulares y agencias verificadas.</p>

        <div className="xl:hidden">
          <AppDownloadCard source="home" />
        </div>

        <Link
          href="/tasador"
          className="flex items-center justify-between gap-3 rounded-xl border border-border bg-accent/5 px-4 py-2.5 transition hover:border-accent"
        >
          <p className="text-sm">
            <span className="font-bold">¿Cuánto vale tu auto?</span>{" "}
            <span className="text-muted-foreground">
              Estimá un precio de mercado en segundos, sin registrarte. Para publicarlo, lo hacés desde la app.
            </span>
          </p>
          <span className="shrink-0 text-xs font-semibold text-accent">Calcular ahora →</span>
        </Link>

        <div className="hidden md:block">
          <FilterBar brands={brands} provinces={provinces} cities={cities} current={currentFilters} />
        </div>
        <details className="group flex flex-col gap-3 md:hidden">
          <summary className="flex cursor-pointer list-none items-center justify-between rounded-2xl border border-border bg-card px-4 py-3 text-sm font-semibold">
            Filtros
            <span className="text-muted-foreground transition group-open:rotate-180">⌄</span>
          </summary>
          <FilterBar brands={brands} provinces={provinces} cities={cities} current={currentFilters} />
        </details>

        <p className="text-sm text-muted-foreground">{total.toLocaleString("es-AR")} autos encontrados</p>

        <VehicleFeed vehicles={vehicles} page={page} totalPages={totalPages} pageHref={buildPageHref} />

        <div className="xl:hidden">
          <AgencyPromoCard source="home_mobile" />
        </div>
      </div>

      <aside className="hidden w-72 shrink-0 flex-col gap-4 xl:flex">
        <AppDownloadCard />

        <div className="flex items-center justify-between rounded-2xl border border-border bg-card p-4">
          <div>
            <p className="text-xs text-muted-foreground">Dólar blue</p>
            <p className="text-lg font-extrabold text-foreground">${usdRate.rate.toLocaleString("es-AR")}</p>
          </div>
          <span className="max-w-[45%] text-right text-[11px] text-muted-foreground">{usdRate.source}</span>
        </div>

        {featuredVehicles.length > 0 && (
          <div className="flex flex-col gap-3 rounded-2xl border border-border bg-card p-4">
            <p className="text-sm font-bold">Autos destacados</p>
            <div className="flex flex-col gap-3">
              {featuredVehicles.map((v) => (
                <Link key={v.id} href={`/car/${v.id}`} className="flex items-center gap-3 group">
                  <div className="relative h-12 w-16 shrink-0 overflow-hidden rounded-lg bg-background">
                    {v.coverImage && (
                      <Image src={v.coverImage} alt={`${v.brand} ${v.model}`} fill sizes="64px" className="object-cover" />
                    )}
                  </div>
                  <div className="min-w-0">
                    <p className="truncate text-xs font-semibold group-hover:text-accent">
                      {v.brand} {v.model} {v.year || ""}
                    </p>
                    <p className="text-xs font-bold text-accent">
                      {v.currency} {v.price.toLocaleString("es-AR")}
                    </p>
                  </div>
                </Link>
              ))}
            </div>
          </div>
        )}

        {popularBrands.length > 0 && (
          <div className="flex flex-col gap-3 rounded-2xl border border-border bg-card p-4">
            <p className="text-sm font-bold">Marcas populares</p>
            <div className="flex flex-wrap gap-1.5">
              {popularBrands.map((b) => (
                <Link
                  key={b.brand}
                  href={facetPath(b.brand)}
                  className="rounded-full border border-border bg-background px-2.5 py-1 text-[11px] font-semibold text-foreground transition hover:border-accent hover:text-accent"
                >
                  {b.brand} <span className="text-muted-foreground">({b.count})</span>
                </Link>
              ))}
            </div>
          </div>
        )}

        {featuredAgencies.length > 0 && (
          <div className="flex flex-col gap-3">
            <div className="flex items-center justify-between">
              <p className="text-sm font-bold">Agencias destacadas</p>
              <Link href="/agencias" className="text-xs font-semibold text-accent">
                Ver todas →
              </Link>
            </div>
            {featuredAgencies.map((a) => (
              <AgencyCard key={a.id} agency={a} />
            ))}
          </div>
        )}

        <AgencyPromoCard source="home_sidebar" />
      </aside>
    </div>
  );
}
