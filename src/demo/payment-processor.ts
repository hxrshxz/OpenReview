import { z } from 'zod';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { retry } from '../shared/retry.js';

// ─── Schemas ──────────────────────────────────────────────────────────────────

const PaymentSchema = z.object({
  amount: z.number().int().positive().max(1_000_000), // in cents
  currency: z.enum(['usd', 'eur', 'gbp']),
  customerId: z.string().min(1).max(64),
  idempotencyKey: z.string().uuid(),
  metadata: z.record(z.string()).optional(),
});

type Payment = z.infer<typeof PaymentSchema>;

const PaymentResultSchema = z.object({
  id: z.string(),
  status: z.enum(['succeeded', 'pending', 'failed']),
  amount: z.number(),
  currency: z.string(),
  createdAt: z.string().datetime(),
});

type PaymentResult = z.infer<typeof PaymentResultSchema>;

// ─── Webhook verification ──────────────────────────────────────────────────────

export function verifyWebhookSignature(
  payload: string,
  signature: string,
  secret: string,
): boolean {
  const expected = createHmac('sha256', secret).update(payload).digest('hex');
  const expectedBuf = Buffer.from(`sha256=${expected}`, 'utf8');
  const actualBuf = Buffer.from(signature, 'utf8');

  // Pad to same length before comparing to avoid length oracle
  const maxLen = Math.max(expectedBuf.length, actualBuf.length);
  const a = Buffer.concat([expectedBuf, Buffer.alloc(maxLen - expectedBuf.length)]);
  const b = Buffer.concat([actualBuf, Buffer.alloc(maxLen - actualBuf.length)]);

  return timingSafeEqual(a, b);
}

// ─── Payment processor ────────────────────────────────────────────────────────

export class PaymentProcessor {
  private readonly apiKey: string;
  private readonly baseUrl: string;
  // Simple in-memory dedup — does not survive restarts
  private readonly processed = new Set<string>();

  constructor(apiKey: string, baseUrl = 'https://api.payments.example.com') {
    if (!apiKey) throw new Error('API key is required');
    this.apiKey = apiKey;
    this.baseUrl = baseUrl;
  }

  async charge(input: unknown): Promise<PaymentResult> {
    const payment = PaymentSchema.parse(input);

    // Idempotency check
    if (this.processed.has(payment.idempotencyKey)) {
      throw new Error(`Duplicate payment: ${payment.idempotencyKey}`);
    }

    const result = await retry(() => this.sendChargeRequest(payment), {
      maxAttempts: 3,
      initialDelayMs: 500,
      backoffFactor: 2,
    });

    this.processed.add(payment.idempotencyKey);
    return result;
  }

  private async sendChargeRequest(payment: Payment): Promise<PaymentResult> {
    const response = await fetch(`${this.baseUrl}/v1/charges`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': payment.idempotencyKey,
      },
      body: JSON.stringify(payment),
    });

    if (!response.ok) {
      const error = await response.text();
      throw new Error(`Payment failed (${response.status}): ${error}`);
    }

    const raw = await response.json();
    return PaymentResultSchema.parse(raw);
  }

  async refund(paymentId: string, amount?: number): Promise<PaymentResult> {
    if (!paymentId) throw new Error('Payment ID is required');

    const body: Record<string, unknown> = { paymentId };
    if (amount !== undefined) {
      if (!Number.isInteger(amount) || amount <= 0) {
        throw new Error('Refund amount must be a positive integer (cents)');
      }
      body.amount = amount;
    }

    const response = await fetch(`${this.baseUrl}/v1/refunds`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    });

    if (!response.ok) {
      const error = await response.text();
      throw new Error(`Refund failed (${response.status}): ${error}`);
    }

    const raw = await response.json();
    return PaymentResultSchema.parse(raw);
  }
}
