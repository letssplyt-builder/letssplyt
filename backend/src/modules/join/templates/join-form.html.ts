import { JOIN_COUNTRY_OPTIONS } from '../join-countries';
import { WEB_JOIN_SMS_OPT_IN_DISCLOSURE } from '../sms-consent';
import { JOIN_PAGE_STYLES, escapeHtml } from './shared-styles';

export function renderJoinFormPage(input: {
  token: string;
  eventTitle: string;
  payerName: string;
  csrfToken: string;
  appBaseUrl?: string;
  errorMessage?: string;
  displayName?: string;
  countryDial?: string;
  phoneNational?: string;
  /** Default `/join/{token}` — groups use `/join/g/{token}`. */
  formActionBase?: string;
  hostLine?: string;
}): string {
  const base = (input.appBaseUrl ?? '').replace(/\/$/, '');
  const termsUrl = `${base}/terms.html`;
  const privacyUrl = `${base}/privacy.html`;
  const countryOptions = JOIN_COUNTRY_OPTIONS.map((country) => {
    const selected = input.countryDial === country.dial ? ' selected' : '';
    return `<option value="${escapeHtml(country.dial)}"${selected}>${escapeHtml(country.label)}</option>`;
  }).join('');

  const formActionBase = input.formActionBase ?? `/join/${input.token}`;
  const hostLine = input.hostLine ?? `${input.payerName} invited you to split the bill`;
  const errorBlock = input.errorMessage
    ? `<div class="error">${escapeHtml(input.errorMessage)}</div>`
    : '';

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Join ${escapeHtml(input.eventTitle)} — LetsSplyt</title>
  <style>${JOIN_PAGE_STYLES}</style>
</head>
<body>
  <div class="page">
    <div class="header">
      <div class="logo-row"><div class="logo-icon">✦</div><div class="logo-text">LetsSplyt</div></div>
      <div class="invite-badge">You're invited</div>
      <h1 class="event-name">${escapeHtml(input.eventTitle)}</h1>
      <p class="host">${escapeHtml(hostLine)}</p>
    </div>
    <div class="body">
      <h2 class="title">Join the group</h2>
      <p class="subtitle">Enter your name and phone number. No app download required.</p>
      ${errorBlock}
      <form method="post" action="${escapeHtml(formActionBase)}/otp/request">
        <input type="hidden" name="csrf_token" value="${escapeHtml(input.csrfToken)}">
        <div class="field">
          <label class="label" for="display_name">Your name</label>
          <input class="input" id="display_name" name="display_name" required maxlength="50"
            value="${escapeHtml(input.displayName ?? '')}" autocomplete="name">
        </div>
        <div class="field">
          <label class="label" for="phone_national">Phone number</label>
          <div class="phone-row">
            <select class="select" id="country_dial" name="country_dial" aria-label="Country code">
              ${countryOptions}
            </select>
            <input class="input phone-input" id="phone_national" name="phone_national" required
              inputmode="tel" autocomplete="tel-national"
              value="${escapeHtml(input.phoneNational ?? '')}" placeholder="(555) 000-0000">
          </div>
        </div>
        <p class="privacy-note">
          Your phone number stays private. LetsSplyt uses it only to verify you and send your payment
          request — it is never shared with the organiser or other guests.
        </p>
        <button class="btn" type="submit">Join →</button>
        <p class="sms-consent">${escapeHtml(WEB_JOIN_SMS_OPT_IN_DISCLOSURE)}</p>
        <p class="legal">
          See our
          <a href="${escapeHtml(termsUrl)}" target="_blank" rel="noopener noreferrer">Terms</a>
          &amp;
          <a href="${escapeHtml(privacyUrl)}" target="_blank" rel="noopener noreferrer">Privacy Policy</a>.
        </p>
      </form>
    </div>
  </div>
</body>
</html>`;
}
