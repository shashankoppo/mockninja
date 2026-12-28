export function invoiceBreakdown(txn: {
  amount_inr: number;
  original_amount_inr?: number | null;
  discount_inr?: number | null;
  referral_discount_inr?: number | null;
}) {
  const original = Number(txn.original_amount_inr ?? 0);
  const discounts = Number(txn.discount_inr ?? 0) + Number(txn.referral_discount_inr ?? 0);
  if (original > 0) {
    const taxable = Math.max(0, original - discounts);
    const gst = Math.max(0, txn.amount_inr - taxable);
    return { taxable, gst, total: txn.amount_inr };
  }
  const gst = Math.max(0, Math.round(txn.amount_inr - txn.amount_inr / 1.18));
  return { taxable: Math.max(0, txn.amount_inr - gst), gst, total: txn.amount_inr };
}
