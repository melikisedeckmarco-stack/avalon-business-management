import type {
  Business,
  BusinessBranch,
  Customer,
  CustomerCreditRepayment,
  PosSale,
} from '../businessTypes.ts';
import { formatDateTime, formatTzs, resolveDisplayBranchPhone } from './formatters.ts';
import { AVALON_RECEIPT_SEAL_LINE } from './avalonSeal.ts';

export type ThermalPaperWidth = 58 | 80;

function escapeHtml(raw: string): string {
  return String(raw || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function printHtmlViaHiddenIframe(htmlBody: string, widthMm: ThermalPaperWidth): void {
  if (typeof document === 'undefined') return;
  const existing = document.getElementById('avalon-thermal-print-frame');
  if (existing) existing.remove();

  const iframe = document.createElement('iframe');
  iframe.id = 'avalon-thermal-print-frame';
  iframe.setAttribute('aria-hidden', 'true');
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';
  iframe.style.visibility = 'hidden';

  document.body.appendChild(iframe);

  const doc = iframe.contentWindow?.document;
  if (!doc) {
    iframe.remove();
    return;
  }

  const maxPx = widthMm === 58 ? '54mm' : '74mm';
  const fontSize = widthMm === 58 ? '11px' : '12px';

  doc.open();
  doc.write(`<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <title>Thermal Receipt</title>
    <style>
      @page {
        size: ${widthMm}mm auto;
        margin: 2mm;
      }
      * {
        box-sizing: border-box;
      }
      html, body {
        margin: 0;
        padding: 0;
        width: ${maxPx};
        font-family: 'Courier New', Courier, monospace;
        font-size: ${fontSize};
        line-height: 1.35;
        color: #000000;
        background: #ffffff;
      }
      .center { text-align: center; }
      .right { text-align: right; }
      .bold { font-weight: 700; }
      .title { font-size: ${widthMm === 58 ? '13px' : '15px'}; font-weight: 700; }
      .muted { font-size: ${widthMm === 58 ? '10px' : '11px'}; }
      .divider { border-top: 1px dashed #000000; margin: 6px 0; }
      .row { display: flex; justify-content: space-between; align-items: baseline; gap: 6px; }
      .item-name { font-weight: 600; word-break: break-word; }
      .promo-box { border: 1px dashed #000000; padding: 5px; margin: 6px 0; text-align: center; }
      .status-box { border: 1px solid #000000; padding: 4px; margin: 6px 0; text-align: center; font-weight: 700; }
    </style>
  </head>
  <body>${htmlBody}</body>
</html>`);
  doc.close();

  window.setTimeout(() => {
    try {
      iframe.contentWindow?.focus();
      iframe.contentWindow?.print();
    } finally {
      window.setTimeout(() => {
        iframe.remove();
      }, 2500);
    }
  }, 150);
}

export function printPosSaleThermalReceipt(params: {
  business: Business;
  branch?: BusinessBranch;
  sale: PosSale;
  promoToken?: { promoCode: string; tokenAmountTzs: number } | null;
  widthMm?: ThermalPaperWidth;
}): void {
  const { business, branch, sale, promoToken, widthMm = 80 } = params;

  const itemsHtml = sale.items
    .map(
      (li) => `
      <div style="margin-bottom:4px;">
        <div class="item-name">${escapeHtml(li.productName)}</div>
        <div class="row muted">
          <span>${li.quantity} × ${escapeHtml(formatTzs(li.unitPriceTzs))}</span>
          <span class="bold">${escapeHtml(formatTzs(li.lineTotalTzs))}</span>
        </div>
      </div>`
    )
    .join('');

  const discountTotal = sale.itemDiscountsTzs + sale.receiptDiscountTzs;
  const paymentsHtml = sale.payments
    .map(
      (p) => `
      <div class="row muted">
        <span>${escapeHtml(p.method)}${p.reference ? ` (${escapeHtml(p.reference)})` : ''}</span>
        <span>${escapeHtml(formatTzs(p.amountTzs))}</span>
      </div>`
    )
    .join('');

  const promoHtml = promoToken
    ? `
      <div class="promo-box">
        <div class="bold muted">ZAWADI YA PROMO SPIN (BURE)</div>
        <div class="bold">${escapeHtml(promoToken.promoCode)} · ${escapeHtml(formatTzs(promoToken.tokenAmountTzs))}</div>
        <div class="muted">Tumia bure kwenye /spin</div>
      </div>`
    : '';

  const displayBranchPhone = resolveDisplayBranchPhone(branch?.phone);
  const html = `
    <div class="center">
      <div class="title">${escapeHtml(business.name)}</div>
      ${branch ? `<div class="muted">${escapeHtml(branch.name)}</div>` : ''}
      ${displayBranchPhone ? `<div class="muted">Simu: ${escapeHtml(displayBranchPhone)}</div>` : ''}
      <div class="muted">${escapeHtml(sale.receiptNumber)}</div>
      <div class="muted">${escapeHtml(formatDateTime(sale.completedAt || sale.createdAt))}</div>
    </div>
    <div class="divider"></div>
    ${itemsHtml}
    <div class="divider"></div>
    <div class="row muted"><span>Jumla Ndogo</span><span>${escapeHtml(formatTzs(sale.subtotalTzs))}</span></div>
    ${
      discountTotal > 0
        ? `<div class="row muted"><span>Punguzo</span><span>-${escapeHtml(formatTzs(discountTotal))}</span></div>`
        : ''
    }
    ${
      sale.taxTotalTzs > 0
        ? `<div class="row muted"><span>Kodi</span><span>${escapeHtml(formatTzs(sale.taxTotalTzs))}</span></div>`
        : ''
    }
    <div class="row bold" style="font-size:13px; margin-top:4px;">
      <span>JUMLA</span>
      <span>${escapeHtml(formatTzs(sale.totalTzs))}</span>
    </div>
    <div class="divider"></div>
    ${paymentsHtml}
    ${
      sale.changeDueTzs > 0
        ? `<div class="row bold"><span>Chenji</span><span>${escapeHtml(formatTzs(sale.changeDueTzs))}</span></div>`
        : ''
    }
    ${promoHtml}
    <div class="divider"></div>
    <div class="center muted">
      <div>Keshia: ${escapeHtml(sale.cashierName)}</div>
      <div>Mteja: ${escapeHtml(sale.customerName || 'Walk-in')}</div>
      <div style="margin-top:4px;" class="bold">Asante kwa kufanya biashara nasi!</div>
      <div style="margin-top:5px; font-size:9px; letter-spacing:0.4px;" class="bold">${escapeHtml(AVALON_RECEIPT_SEAL_LINE)}</div>
    </div>
  `;

  printHtmlViaHiddenIframe(html, widthMm);
}

export function printCreditRepaymentThermalReceipt(params: {
  business: Business;
  customer?: Customer;
  repayment: CustomerCreditRepayment;
  widthMm?: ThermalPaperWidth;
}): void {
  const { business, customer, repayment, widthMm = 80 } = params;
  const methodLabel =
    repayment.method === 'MOBILE_MONEY'
      ? 'Simu (Mobile Money)'
      : repayment.method === 'BANK'
      ? 'Benki (Bank)'
      : 'Taslimu (Cash)';

  const html = `
    <div class="center">
      <div class="title">${escapeHtml(business.name)}</div>
      <div class="bold muted">RISITI YA MALIPO YA DENI</div>
      <div class="muted">${escapeHtml(formatDateTime(repayment.createdAt))}</div>
    </div>
    <div class="divider"></div>
    <div class="row muted"><span>Mteja:</span><span class="bold">${escapeHtml(repayment.customerName)}</span></div>
    ${customer?.phone ? `<div class="row muted"><span>Simu:</span><span>${escapeHtml(customer.phone)}</span></div>` : ''}
    <div class="row muted"><span>Njia:</span><span>${escapeHtml(methodLabel)}</span></div>
    ${
      repayment.reference
        ? `<div class="row muted"><span>Kumbukumbu:</span><span>${escapeHtml(repayment.reference)}</span></div>`
        : ''
    }
    <div class="divider"></div>
    <div class="row muted"><span>Deni la Awali:</span><span>${escapeHtml(formatTzs(repayment.balanceBeforeTzs))}</span></div>
    <div class="row bold" style="font-size:13px; margin:3px 0;">
      <span>KIASI KILICHOLIPWA:</span>
      <span>${escapeHtml(formatTzs(repayment.amountTzs))}</span>
    </div>
    <div class="row bold">
      <span>SALIO LILILOBAKI:</span>
      <span>${escapeHtml(formatTzs(repayment.balanceAfterTzs))}</span>
    </div>
    <div class="status-box">
      ${repayment.paidInFull ? 'HALI: AMELIPA DENI LOTE (TZS 0)' : 'HALI: MALIPO YA SEHEMU'}
    </div>
    ${repayment.notes ? `<div class="muted">Maelezo: ${escapeHtml(repayment.notes)}</div>` : ''}
    <div class="divider"></div>
    <div class="center muted">
      <div>Aliyepokea: ${escapeHtml(repayment.recordedByName)}</div>
      <div style="margin-top:4px;" class="bold">Asante kwa uaminifu wako!</div>
      <div style="margin-top:5px; font-size:9px; letter-spacing:0.4px;" class="bold">${escapeHtml(AVALON_RECEIPT_SEAL_LINE)}</div>
    </div>
  `;

  printHtmlViaHiddenIframe(html, widthMm);
}
