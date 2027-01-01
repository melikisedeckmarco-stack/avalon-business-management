/**
 * High-definition PNG receipt generator for Avalon Pay transactions.
 * Strict client-side HTML5 Canvas rendering (PNG only, no external fonts/PDFs).
 */

export interface AvalonPayReceiptPayload {
  refCode: string;
  txType: 'AGENT_DEPOSIT' | 'AGENT_WITHDRAW' | 'OTC_TRANSFER';
  amountTzs: number;
  feeTzs?: number;
  customerName?: string;
  customerAccountNo?: string;
  customerPhoneMasked?: string;
  agentBusinessName?: string;
  tillNumber?: string;
  agentCode?: string;
  balanceAfterTzs?: number;
  createdAt: string;
  isTrial?: boolean;
}

export function downloadAvalonPayReceiptPng(payload: AvalonPayReceiptPayload): void {
  if (typeof document === 'undefined') return;

  const canvas = document.createElement('canvas');
  canvas.width = 700;
  canvas.height = 920;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  // Background
  const gradient = ctx.createLinearGradient(0, 0, 0, 920);
  gradient.addColorStop(0, '#071942');
  gradient.addColorStop(0.3, '#0b245e');
  gradient.addColorStop(1, '#05112e');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 700, 920);

  // Border & Gold Accent
  ctx.strokeStyle = '#f59e0b';
  ctx.lineWidth = 4;
  ctx.strokeRect(16, 16, 668, 888);

  ctx.strokeStyle = 'rgba(255, 255, 255, 0.15)';
  ctx.lineWidth = 1;
  ctx.strokeRect(24, 24, 652, 872);

  // Header Title
  ctx.textAlign = 'center';
  ctx.fillStyle = '#f59e0b';
  ctx.font = 'bold 28px sans-serif';
  ctx.fillText('AVALON PAY TANZANIA', 350, 70);

  ctx.fillStyle = '#93c5fd';
  ctx.font = '14px sans-serif';
  ctx.fillText('RISITI RASMI YA KIELEKTRONIKI · E-RECEIPT', 350, 96);

  // Trial Watermark Badge
  if (payload.isTrial !== false) {
    ctx.fillStyle = 'rgba(245, 158, 11, 0.15)';
    ctx.fillRect(180, 114, 340, 28);
    ctx.strokeStyle = '#f59e0b';
    ctx.lineWidth = 1;
    ctx.strokeRect(180, 114, 340, 28);
    ctx.fillStyle = '#fbbf24';
    ctx.font = 'bold 11px monospace';
    ctx.fillText('★ MWAMALA WA MAJARIBIO (TRIAL SYSTEM) ★', 350, 132);
  }

  // Divider Line
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.2)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(40, 156);
  ctx.lineTo(660, 156);
  ctx.stroke();

  // Transaction Type & Amount Banner
  const typeLabel =
    payload.txType === 'AGENT_DEPOSIT'
      ? 'KUWEKA PESA KWA WAKALA (CASH-IN)'
      : payload.txType === 'AGENT_WITHDRAW'
        ? 'KUTOA PESA KWA WAKALA (CASH-OUT)'
        : 'HAMISHO LA SECRET PIN (OTC CASH)';

  ctx.fillStyle = '#cbd5e1';
  ctx.font = 'bold 13px sans-serif';
  ctx.fillText(typeLabel, 350, 185);

  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 36px monospace';
  ctx.fillText(`TZS ${Math.round(payload.amountTzs).toLocaleString()}`, 350, 230);

  if (payload.feeTzs && payload.feeTzs > 0) {
    ctx.fillStyle = '#94a3b8';
    ctx.font = '13px sans-serif';
    ctx.fillText(`Tozo / Ada: TZS ${Math.round(payload.feeTzs).toLocaleString()}`, 350, 254);
  }

  // Content Box
  ctx.fillStyle = 'rgba(255, 255, 255, 0.06)';
  ctx.fillRect(40, 275, 620, 480);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.12)';
  ctx.strokeRect(40, 275, 620, 480);

  const drawRow = (y: number, label: string, value: string, highlight = false) => {
    ctx.textAlign = 'left';
    ctx.fillStyle = '#94a3b8';
    ctx.font = '13px sans-serif';
    ctx.fillText(label, 65, y);

    ctx.textAlign = 'right';
    ctx.fillStyle = highlight ? '#34d399' : '#ffffff';
    ctx.font = highlight ? 'bold 14px monospace' : 'bold 13px sans-serif';
    ctx.fillText(value, 635, y);

    ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
    ctx.beginPath();
    ctx.moveTo(65, y + 10);
    ctx.lineTo(635, y + 10);
    ctx.stroke();
  };

  let rowY = 315;
  drawRow(rowY, 'Namba ya Muamala (Ref Code)', payload.refCode, true);

  rowY += 45;
  drawRow(rowY, 'Hali ya Muamala (Status)', 'IMEKAMILIKA (SUCCESS)');

  if (payload.customerName) {
    rowY += 45;
    drawRow(rowY, 'Mteja (Customer Name)', payload.customerName);
  }

  if (payload.customerAccountNo) {
    rowY += 45;
    drawRow(rowY, 'Akaunti ya Mteja', payload.customerAccountNo);
  }

  if (payload.customerPhoneMasked) {
    rowY += 45;
    drawRow(rowY, 'Simu ya Mteja (Masked)', payload.customerPhoneMasked);
  }

  if (payload.agentBusinessName) {
    rowY += 45;
    drawRow(rowY, 'Wakala Rasmi (Agent)', payload.agentBusinessName);
  }

  if (payload.tillNumber) {
    rowY += 45;
    drawRow(rowY, 'Namba ya Till ya Wakala', payload.tillNumber);
  }

  if (payload.agentCode) {
    rowY += 45;
    drawRow(rowY, 'Agent Code', payload.agentCode);
  }

  if (payload.balanceAfterTzs !== undefined) {
    rowY += 45;
    drawRow(rowY, 'Salio Jipya la Akaunti', `TZS ${Math.round(payload.balanceAfterTzs).toLocaleString()}`, true);
  }

  rowY += 45;
  const dateFormatted = new Date(payload.createdAt).toLocaleString('en-GB', {
    timeZone: 'Africa/Dar_es_Salaam',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
  drawRow(rowY, 'Tarehe na Saa (EAT)', dateFormatted);

  // Security Note
  ctx.textAlign = 'center';
  ctx.fillStyle = '#38bdf8';
  ctx.font = '11px sans-serif';
  ctx.fillText('🔒 Muamala umethibitishwa kidijitali na mfumo wa Avalon Pay', 350, 790);

  ctx.fillStyle = '#94a3b8';
  ctx.font = '10px sans-serif';
  ctx.fillText('Ulinzi wa Faragha: Salio la mtaji wa wakala na namba za siri za wateja zimehifadhiwa kiusalama.', 350, 810);

  // Footer Tagline
  ctx.fillStyle = '#64748b';
  ctx.font = '11px monospace';
  ctx.fillText('Avalon Pay Ecosystem · Bank of Tanzania Sandbox Edition', 350, 860);

  // Convert to PNG & Download
  const dataUrl = canvas.toDataURL('image/png');
  const a = document.createElement('a');
  a.href = dataUrl;
  a.download = `AvalonPay-${payload.refCode}.png`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
}
