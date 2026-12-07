// Compile-time check of the public types (tsc --noEmit via tsconfig.test.json).
import UCItemDefault, { UCItem, Webhook, type Order, type PaymentIntent, NotFoundError } from "../src/index.js";

async function demo(): Promise<void> {
  const c: UCItem = new UCItemDefault("sk_test_x");
  const o: Order = await c.orders.create({ description: "Pro", line_items: [{ description: "Pro", unit_amount: 1 }] });
  const pi: PaymentIntent | null = o.latest_payment_intent;
  const status: string | undefined = pi?.status;
  const replayed: boolean | undefined = o.lastResponse?.idempotentReplayed;
  const e = Webhook.constructEvent("{}", "t=1,v1=00", "whsec_x");
  const t: "payment_intent.succeeded" | string = e.type;
  // @ts-expect-error unknown parameter
  await c.orders.create({ description: "Pro", line_items: [], surprise: 1 });
  void [status, replayed, t, NotFoundError];
}
void demo;
