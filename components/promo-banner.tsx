import { loadPricingConfig } from "@/lib/pricing-config-store";
import { describePromoWindow, effectiveRates } from "@/lib/pricing-config";
import { naira } from "@/lib/format-money";
import { PromoStrip } from "./promo-strip";

/**
 * The promotional advert, shown above everything on the homepage and the
 * booking page.
 *
 * Reads `pricing_config` — the same record the quote engine prices from — so
 * the banner cannot advertise a sale the booking form will not honour, and it
 * disappears on its own the day the window closes with no deploy and nothing
 * to remember to switch off.
 */
export async function PromoBanner() {
  const { config } = await loadPricingConfig();
  const rates = effectiveRates(config);

  if (!rates.active) return null;

  // Lead with the shortest package the sale actually lowers, rather than
  // listing the whole ladder in a one-line strip — and never name a package
  // whose price is unchanged. `rates.active` guarantees one of these matches.
  const lead = rates.packages.tiers.find(
    (tier, i) => tier.price < (rates.standard.tiers[i]?.price ?? tier.price)
  );

  const headline = lead
    ? `${lead.label} from ${naira(lead.price)} — was ${naira(
        rates.standard.tiers.find((t) => t.hours === lead.hours)!.price
      )}`
    : `Extra hours from ${naira(rates.packages.extraHour)} — was ${naira(
        rates.standard.extraHour
      )}`;

  return (
    <PromoStrip
      name={rates.name}
      blurb={config.promo.blurb}
      window={describePromoWindow(config.promo)}
      headline={headline}
      // Identity, not content: editing the blurb mid-sale shouldn't resurrect
      // the banner for everyone who already closed it.
      storageKey={`ca-promo:${rates.name}:${config.promo.startDate}:${config.promo.endDate}`}
    />
  );
}
