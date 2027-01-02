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

export interface InvoiceSeller {
  legal_entity_name?: string;
  gstin?: string;
  billing_address?: string;
  support_email?: string;
}

export interface InvoiceDocumentInput {
  invoiceNumber: string;
  createdAt: string;
  status: string;
  billedTo: string;
  planName: string;
  originalAmount: number;
  discount: number;
  referralDiscount: number;
  paymentMethod: string | null;
  amountInr: number;
  taxable: number;
  gst: number;
  seller?: InvoiceSeller;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function money(value: number): string {
  return `₹${Number(value || 0).toLocaleString('en-IN')}`;
}

export function buildInvoiceHtml(input: InvoiceDocumentInput): string {
  const date = new Date(input.createdAt);
  const sellerName = input.seller?.legal_entity_name?.trim() || 'Mock Ninja';
  const gstin = input.seller?.gstin?.trim() || '';
  const address = input.seller?.billing_address?.trim() || '';
  const support = input.seller?.support_email?.trim() || 'support@mockninja.in';
  const discountRows = [
    input.discount > 0 ? `<tr><td>Promo discount</td><td class="num">-${money(input.discount)}</td></tr>` : '',
    input.referralDiscount > 0 ? `<tr><td>Referral discount</td><td class="num">-${money(input.referralDiscount)}</td></tr>` : '',
  ].join('');

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>${gstin ? 'Tax invoice' : 'Payment receipt'} ${escapeHtml(input.invoiceNumber)}</title>
  <style>
    body { font-family: Georgia, serif; color: #12263f; margin: 32px; }
    h1 { font-size: 22px; margin: 0 0 4px; }
    .muted { color: #5b6b80; font-size: 13px; }
    table { width: 100%; border-collapse: collapse; margin-top: 24px; }
    td, th { padding: 8px 0; border-bottom: 1px solid #d7dee8; text-align: left; }
    .num { text-align: right; }
    .total td { font-weight: 700; border-bottom: 0; }
  </style>
</head>
<body>
  <h1>${escapeHtml(sellerName)}</h1>
  <p class="muted">${gstin ? 'Tax invoice' : 'Payment receipt'} · Secured by ELSxGlobal · Technical partner of Mock Ninja.</p>
  ${gstin ? `<p class="muted">GSTIN: ${escapeHtml(gstin)}</p>` : ''}
  ${address ? `<p class="muted">${escapeHtml(address)}</p>` : ''}
  <p><strong>Invoice No:</strong> ${escapeHtml(input.invoiceNumber)}<br />
     <strong>Date:</strong> ${escapeHtml(date.toLocaleString('en-IN'))}<br />
     <strong>Status:</strong> ${escapeHtml(input.status)}</p>
  <p><strong>Billed to:</strong> ${escapeHtml(input.billedTo)}</p>
  <table>
    <thead><tr><th>Description</th><th class="num">Amount</th></tr></thead>
    <tbody>
      <tr><td>${escapeHtml(input.planName)} plan</td><td class="num">${money(input.originalAmount)}</td></tr>
      ${discountRows}
      <tr><td>Taxable value</td><td class="num">${money(input.taxable)}</td></tr>
      <tr><td>GST (18%)</td><td class="num">${money(input.gst)}</td></tr>
      <tr class="total"><td>Total paid</td><td class="num">${money(input.amountInr)}</td></tr>
    </tbody>
  </table>
  <p class="muted">Payment method: ${escapeHtml(input.paymentMethod || 'N/A')}</p>
  <p class="muted">This is a computer-generated ${gstin ? 'invoice' : 'receipt'} and does not require a physical signature. Billing queries: ${escapeHtml(support)}</p>
</body>
</html>`;
}

export function downloadInvoiceHtml(invoiceNumber: string, html: string) {
  const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${invoiceNumber}.html`;
  link.click();
  URL.revokeObjectURL(url);
}
