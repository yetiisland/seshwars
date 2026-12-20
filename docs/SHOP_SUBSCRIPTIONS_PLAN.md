# Shop Subscriptions Plan

Paid plans for skate shops to claim and enhance their spot pages.

---

## What shops get

- **Verified badge** on their spot page and in map/list views
- **Link in bio** (clickable website, Instagram, TikTok links on the spot page)
- **Photo gallery** (up to 20 photos vs. standard 5)
- **Weekly stats** email: views, saves, directions taps for the last 7 days
- **Priority placement** in nearby spot list (pinned above unverified results
  within same city/filter)
- **Event posts** (time-limited announcements: sales, demos, league nights)
  shown as a banner on their spot page and in the feed for followers

---

## Pricing options

### Option A: Monthly

| Tier       | Price | Notes                            |
|------------|-------|----------------------------------|
| Starter    | $9/mo | Verified badge + links           |
| Pro        | $19/mo| Starter + gallery + weekly stats |
| Premium    | $39/mo| Pro + priority placement + events|

### Option B: Annual (save ~20%)

| Tier       | Price   | Equivalent  |
|------------|---------|-------------|
| Starter    | $89/yr  | $7.40/mo    |
| Pro        | $179/yr | $14.90/mo   |
| Premium    | $359/yr | $29.90/mo   |

### Option C: One-time lifetime

| Tier       | Price   |
|------------|---------|
| Pro        | $299    |
| Premium    | $599    |

Lifetime tier is for shops that prefer to avoid recurring billing. No event posts
(those need an active subscription to prevent abandoned listings from cluttering
the feed). Stats email continues indefinitely.

---

## Billing via Stripe

- Monthly and annual plans use Stripe Subscriptions
- Lifetime uses a one-time Stripe Checkout session
- Annual billing charged upfront (not monthly)
- Cancel anytime from the shop's settings page (subscription ends at period end,
  no proration refund for annual)
- Grace period: 7 days after a failed payment before features are downgraded

---

## Implementation notes (not built yet)

1. Add `subscription_tier` column to `spots` (or a separate `shop_subscriptions`
   table keyed to `spot_id`) tracking tier + expiry date
2. Stripe webhook edge function to update tier on payment/cancellation events
3. Verified badge: rendered in SpotCard and SpotDetail header when tier is set
4. Priority sort: `filteredByDistance` in App.jsx adds a tiebreak for verified shops
5. Stats email: a weekly Supabase Cron Job calling the Resend API (same pattern
   as `notify-new-spot` edge function)
6. Event posts: new `shop_events` table (title, description, starts_at, ends_at,
   spot_id); shown as a banner when `starts_at <= now() <= ends_at`
