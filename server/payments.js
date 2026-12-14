// Payment provider: Stripe Checkout when STRIPE_SECRET_KEY is set, otherwise a clearly-labelled demo checkout.
import { createHmac, timingSafeEqual } from 'node:crypto';
import { PRODUCTS, setPurchaseRef } from './economy.js';

const KEY = process.env.STRIPE_SECRET_KEY;
const WEBHOOK_SECRET = process.env.STRIPE_WEBHOOK_SECRET;
export const mode = KEY ? 'stripe' : process.env.DISABLE_DEMO_PAYMENTS ? 'off' : 'demo';

export async function createCheckout(purchaseId, product, origin) {
  const p = PRODUCTS[product];
  const form = new URLSearchParams({
    mode: 'payment',
    'line_items[0][quantity]': '1',
    'line_items[0][price_data][currency]': 'usd',
    'line_items[0][price_data][unit_amount]': String(p.cents),
    'line_items[0][price_data][product_data][name]': `Chess Arena — ${p.name}`,
    client_reference_id: purchaseId,
    'metadata[purchase_id]': purchaseId,
    success_url: `${origin}/#/shop?purchase=${purchaseId}`,
    cancel_url: `${origin}/#/shop`,
  });
  const res = await fetch('https://api.stripe.com/v1/checkout/sessions', {
    method: 'POST', body: form,
    headers: { authorization: `Bearer ${KEY}`, 'content-type': 'application/x-www-form-urlencoded' },
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error?.message || 'Stripe error');
  setPurchaseRef(purchaseId, data.id);
  return data.url;
}

/** Verify a Stripe webhook signature (v1 scheme). Returns the parsed event or null. */
export function verifyWebhook(rawBody, header) {
  if (!WEBHOOK_SECRET || !header) return null;
  const pairs = header.split(',').map((kv) => kv.split('='));
  const t = pairs.find(([k]) => k === 't')?.[1];
  const sigs = pairs.filter(([k]) => k === 'v1').map(([, v]) => v);
  if (!t || !sigs.length || Math.abs(Date.now() / 1000 - Number(t)) > 300) return null;
  const expected = Buffer.from(createHmac('sha256', WEBHOOK_SECRET).update(`${t}.${rawBody}`).digest('hex'));
  const ok = sigs.some((s) => { const b = Buffer.from(s); return b.length === expected.length && timingSafeEqual(b, expected); });
  return ok ? JSON.parse(rawBody) : null;
}
