import { JOIN_PAGE_STYLES, escapeHtml } from '../../join/templates/shared-styles';

export interface BreakdownRow {
  displayName: string;
  itemSummary: string | null;
  amountLabel: string;
  isViewer: boolean;
  isOrganiser: boolean;
}

export interface BreakdownPaymentLink {
  label: string;
  url: string;
  appUrl?: string;
  androidIntentUrl?: string;
  isInstruction: boolean;
}

function formatParticipantLabel(row: BreakdownRow): string {
  const tags: string[] = [];
  if (row.isViewer) tags.push('you');
  if (row.isOrganiser) tags.push('organiser');
  const suffix = tags.length > 0 ? ` (${tags.join(', ')})` : '';
  return `${escapeHtml(row.displayName)}${suffix}`;
}

export interface BreakdownEarlierDue {
  eventTitle: string;
  amountLabel: string;
}

export interface BreakdownPageParams {
  eventTitle: string;
  payerName: string;
  currency: string;
  rows: BreakdownRow[];
  totalLabel: string;
  viewerShareLabel: string | null;
  paymentLinks: BreakdownPaymentLink[];
  earlierDues?: BreakdownEarlierDue[];
  payTotalLabel?: string | null;
}

function escapeHref(url: string): string {
  return url.replace(/"/g, '&quot;');
}

export const BREAKDOWN_PAY_OPENER_SCRIPT = `
function letsSplytOpenPay(anchor, event) {
  var web = anchor.getAttribute('href');
  var app = anchor.getAttribute('data-app-url');
  var intent = anchor.getAttribute('data-android-intent');
  var ua = navigator.userAgent || '';
  var isAndroid = /Android/i.test(ua);
  var isIOS = /iPhone|iPad|iPod/i.test(ua);
  var mobile = isAndroid || isIOS;
  if (!mobile || (!app && !intent)) {
    return true;
  }
  event.preventDefault();
  if (isAndroid && intent) {
    window.location.href = intent;
    return false;
  }
  if (!app) {
    window.location.href = web;
    return false;
  }
  var leftPage = false;
  var markLeft = function() { leftPage = true; };
  window.addEventListener('pagehide', markLeft);
  window.addEventListener('blur', markLeft);
  document.addEventListener('visibilitychange', function() {
    if (document.hidden) { leftPage = true; }
  });
  // Direct custom-scheme navigation from the tap — required on iOS (hidden iframe does not open apps).
  window.location.href = app;
  setTimeout(function() {
    window.removeEventListener('pagehide', markLeft);
    window.removeEventListener('blur', markLeft);
    if (!leftPage && !document.hidden) {
      window.location.href = web;
    }
  }, 2800);
  return false;
}
`.trim();

function renderEarlierDuesSection(params: BreakdownPageParams): string {
  const earlier = params.earlierDues ?? [];
  if (earlier.length === 0) {
    return '';
  }

  const rows = earlier
    .map(
      (due) => `<tr class="split-row">
        <td class="col-name">${escapeHtml(due.eventTitle)}</td>
        <td class="col-amount">${escapeHtml(due.amountLabel)}</td>
      </tr>`,
    )
    .join('');

  return `<div class="earlier-section">
      <h2 class="title">Also unpaid</h2>
      <p class="subtitle">Earlier events with ${escapeHtml(params.payerName)} that are still outstanding. Not itemized.</p>
      <table class="split-table">
        <thead>
          <tr>
            <th>Event</th>
            <th style="text-align:right">Amount</th>
          </tr>
        </thead>
        <tbody>${rows}</tbody>
      </table>
    </div>`;
}

function renderPaymentSection(params: BreakdownPageParams): string {
  const payTotal = params.payTotalLabel ?? params.viewerShareLabel;
  if (!payTotal || params.paymentLinks.length === 0) {
    return '';
  }

  const buttons = params.paymentLinks
    .map((link) => {
      if (link.isInstruction) {
        return `<p class="pay-instruction">${escapeHtml(link.url)}</p>`;
      }
      const appAttr = link.appUrl ? ` data-app-url="${escapeHref(link.appUrl)}"` : '';
      const intentAttr = link.androidIntentUrl
        ? ` data-android-intent="${escapeHref(link.androidIntentUrl)}"`
        : '';
      return `<a class="pay-btn" href="${escapeHref(link.url)}"${appAttr}${intentAttr} onclick="return letsSplytOpenPay(this, event)">${escapeHtml(link.label)}</a>`;
    })
    .join('');

  const hasEarlier = (params.earlierDues ?? []).length > 0;
  const amountCopy = hasEarlier
    ? `You owe <strong>${escapeHtml(payTotal)}</strong> to ${escapeHtml(params.payerName)} (this event + earlier unpaid)`
    : `You owe <strong>${escapeHtml(payTotal)}</strong> to ${escapeHtml(params.payerName)}`;
  const note = hasEarlier
    ? 'Tap a button to open your payment app with the combined amount pre-filled. Settlement in LetsSplyt is still per event.'
    : 'Tap a button to open your payment app with the amount pre-filled.';

  return `<div class="pay-section">
      <h2 class="pay-title">Pay your share</h2>
      <p class="pay-amount">${amountCopy}</p>
      <div class="pay-actions">${buttons}</div>
      <p class="pay-note">${note}</p>
    </div>`;
}

export function renderBreakdownPage(params: BreakdownPageParams): string {
  const title = escapeHtml(params.eventTitle);
  const payer = escapeHtml(params.payerName);
  const showItems = params.rows.some((row) => row.itemSummary);

  const tableRows = params.rows
    .map((row) => {
      const nameCell = row.isViewer
        ? `<strong>${formatParticipantLabel(row)}</strong>`
        : formatParticipantLabel(row);
      const itemsCell = row.itemSummary ? escapeHtml(row.itemSummary) : '—';
      const rowClass = row.isViewer ? 'split-row split-row-you' : 'split-row';
      return `<tr class="${rowClass}">
        <td class="col-name">${nameCell}</td>
        ${showItems ? `<td class="col-items">${itemsCell}</td>` : ''}
        <td class="col-amount">${escapeHtml(row.amountLabel)}</td>
      </tr>`;
    })
    .join('');

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="robots" content="noindex, nofollow">
  <title>Split breakdown — LetsSplyt</title>
  <style>
    ${JOIN_PAGE_STYLES}
    .split-table { width: 100%; border-collapse: collapse; font-size: 14px; margin-top: 8px; }
    .split-table th {
      text-align: left; font-size: 11px; font-weight: 700; color: #6B7280;
      padding: 8px 6px; border-bottom: 1.5px solid #E5E7EB;
      letter-spacing: 0.04em; text-transform: uppercase;
    }
    .split-table td { padding: 12px 6px; border-bottom: 1px solid #F3F4F6; vertical-align: top; }
    .col-name { font-weight: 600; width: 34%; }
    .col-items { color: #6B7280; font-size: 13px; width: 40%; }
    .col-amount { font-weight: 700; text-align: right; white-space: nowrap; }
    .split-row-you { background: #EEF2FF; }
    .split-row-you td { border-bottom-color: #C7D2FE; }
    .total-row td {
      border-bottom: none; padding-top: 14px; font-weight: 800; font-size: 15px;
      border-top: 1.5px solid #E5E7EB;
    }
    .footnote { font-size: 11px; color: #9CA3AF; margin-top: 20px; line-height: 1.5; text-align: center; }
    .pay-section {
      margin-top: 28px; padding-top: 24px; border-top: 1.5px solid #E5E7EB;
    }
    .pay-title { font-size: 18px; font-weight: 800; margin-bottom: 6px; color: #111827; }
    .pay-amount { font-size: 14px; color: #4B5563; margin-bottom: 16px; line-height: 1.5; }
    .pay-actions { display: flex; flex-wrap: wrap; gap: 10px; margin-bottom: 12px; }
    .pay-btn {
      display: inline-block; padding: 12px 18px; border-radius: 12px;
      background: #0E5C66; color: #fff; font-weight: 700; font-size: 14px;
      text-decoration: none; text-align: center;
    }
    .pay-instruction {
      width: 100%; font-size: 14px; color: #374151; background: #F9FAFB;
      border: 1px solid #E5E7EB; border-radius: 12px; padding: 12px 14px; margin: 0;
    }
    .pay-note { font-size: 12px; color: #9CA3AF; line-height: 1.4; }
    .earlier-section { margin-top: 28px; }
  </style>
</head>
<body>
  <div class="page">
    <div class="header">
      <div class="logo-row"><div class="logo-icon">✦</div><div class="logo-text">LetsSplyt</div></div>
      <div class="invite-badge">Split breakdown</div>
      <h1 class="event-name">${title}</h1>
      <p class="host">${payer} paid the bill</p>
    </div>
    <div class="body">
      <h2 class="title">Who owes what</h2>
      <p class="subtitle">Your row is highlighted. Amounts include tax and tip where applicable.</p>
      <table class="split-table">
        <thead>
          <tr>
            <th>Name</th>
            ${showItems ? '<th>Items</th>' : ''}
            <th style="text-align:right">Amount</th>
          </tr>
        </thead>
        <tbody>
          ${tableRows}
          <tr class="total-row">
            <td${showItems ? '' : ''}>Total</td>
            ${showItems ? '<td></td>' : ''}
            <td class="col-amount">${escapeHtml(params.totalLabel)}</td>
          </tr>
        </tbody>
      </table>
      ${renderEarlierDuesSection(params)}
      ${renderPaymentSection(params)}
      <p class="footnote">This link is personal — only share if you are comfortable showing the full split.</p>
    </div>
  </div>
  <script>${BREAKDOWN_PAY_OPENER_SCRIPT}</script>
</body>
</html>`;
}

export function renderBreakdownNotFoundPage(): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="robots" content="noindex, nofollow">
  <title>Link not found — LetsSplyt</title>
  <style>${JOIN_PAGE_STYLES}</style>
</head>
<body>
  <div class="page">
    <div class="header">
      <div class="logo-row"><div class="logo-icon">✦</div><div class="logo-text">LetsSplyt</div></div>
      <div class="invite-badge">Not found</div>
    </div>
    <div class="body center">
      <h2 class="title">This split link is invalid or has expired</h2>
      <p class="subtitle">Ask the person who paid the bill to send you a new message.</p>
    </div>
  </div>
</body>
</html>`;
}

export function renderBreakdownClosedPage(eventTitle?: string): string {
  const title = eventTitle ? escapeHtml(eventTitle) : 'This split';
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="robots" content="noindex, nofollow">
  <title>Split closed — LetsSplyt</title>
  <style>${JOIN_PAGE_STYLES}</style>
</head>
<body>
  <div class="page">
    <div class="header">
      <div class="logo-row"><div class="logo-icon">✦</div><div class="logo-text">LetsSplyt</div></div>
      <div class="invite-badge">Split closed</div>
      <h1 class="event-name">${title}</h1>
    </div>
    <div class="body center">
      <div class="success-icon">✓</div>
      <h2 class="title">This split has closed</h2>
      <p class="subtitle">The event is fully settled and this breakdown link is no longer available.</p>
    </div>
  </div>
</body>
</html>`;
}
