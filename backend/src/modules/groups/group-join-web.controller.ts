import type { Request, Response } from 'express';
import { AppError } from '../../infrastructure/errors';
import { getConfig } from '../../infrastructure/config';
import {
  createCsrfToken,
  createJoinSessionId,
  readJoinSessionFromCookies,
  setJoinCookies,
  validateCsrf,
} from '../join/join-cookies';
import { JoinServiceError } from '../join/join-web.service';
import { renderExpiredPage } from '../join/templates/expired.html';
import { renderJoinFormPage } from '../join/templates/join-form.html';
import { renderJoinSuccessPage } from '../join/templates/join-success.html';
import { renderLockedPage } from '../join/templates/locked.html';
import { renderOtpEntryPage } from '../join/templates/otp-entry.html';
import {
  loadGroupJoinContext,
  submitGroupJoinPhone,
  verifyGroupJoinOtp,
} from './group-join.service';

function sendHtml(res: Response, html: string, status = 200): void {
  res.status(status).type('html').send(html);
}

function appBaseUrl(): string {
  return getConfig().appBaseUrl;
}

function formActionBase(token: string): string {
  return `/join/g/${token}`;
}

function ensureCsrf(req: Request, res: Response): boolean {
  const submitted = typeof req.body?.csrf_token === 'string' ? req.body.csrf_token : undefined;
  if (!validateCsrf(req.headers.cookie, submitted)) {
    sendHtml(
      res,
      renderJoinFormPage({
        token: req.params.token ?? '',
        eventTitle: 'Trip',
        payerName: 'Someone',
        csrfToken: createCsrfToken(),
        appBaseUrl: appBaseUrl(),
        formActionBase: formActionBase(req.params.token ?? ''),
        hostLine: 'Someone invited you to a trip',
        errorMessage: 'Session expired. Please try again.',
      }),
      403,
    );
    return false;
  }
  return true;
}

function sessionIdFromRequest(req: Request): string {
  return readJoinSessionFromCookies(req.headers.cookie) ?? createJoinSessionId();
}

export async function getGroupJoinPage(req: Request, res: Response): Promise<void> {
  const token = req.params.token ?? '';
  const { pageKind, context } = await loadGroupJoinContext(token);

  if (pageKind === 'not_found') {
    sendHtml(res, renderExpiredPage(), 404);
    return;
  }

  if (pageKind === 'expired') {
    sendHtml(res, renderExpiredPage(context?.groupTitle));
    return;
  }

  if (pageKind === 'locked') {
    sendHtml(res, renderLockedPage(context?.groupTitle));
    return;
  }

  const csrfToken = createCsrfToken();
  const sessionId = createJoinSessionId();
  setJoinCookies(res, csrfToken, sessionId);

  sendHtml(
    res,
    renderJoinFormPage({
      token,
      eventTitle: context!.groupTitle,
      payerName: context!.payerName,
      csrfToken,
      appBaseUrl: appBaseUrl(),
      formActionBase: formActionBase(token),
      hostLine: `${context!.payerName} invited you to a trip`,
    }),
  );
}

export async function postGroupJoinOtpRequest(req: Request, res: Response): Promise<void> {
  const token = req.params.token ?? '';
  if (!ensureCsrf(req, res)) return;

  const sessionId = sessionIdFromRequest(req);
  const displayName = String(req.body?.display_name ?? '');
  const countryDial = String(req.body?.country_dial ?? '+1');
  const phoneNational = String(req.body?.phone_national ?? '');

  try {
    const result = await submitGroupJoinPhone({
      token,
      displayName,
      countryDial,
      phoneNational,
    });

    const csrfToken = createCsrfToken();
    setJoinCookies(res, csrfToken, sessionId);

    const { context } = await loadGroupJoinContext(token);
    sendHtml(
      res,
      renderOtpEntryPage({
        token,
        eventTitle: context?.groupTitle ?? 'Trip',
        phoneE164: result.phoneE164,
        displayName: result.displayName,
        csrfToken,
        formActionBase: formActionBase(token),
      }),
    );
  } catch (err) {
    await handleGroupJoinFormError(req, res, err, { displayName, countryDial, phoneNational });
  }
}

export async function postGroupJoinOtpVerify(req: Request, res: Response): Promise<void> {
  const token = req.params.token ?? '';
  if (!ensureCsrf(req, res)) return;

  const displayName = String(req.body?.display_name ?? '');
  const phoneE164 = String(req.body?.phone_e164 ?? '');
  const code = String(req.body?.code ?? '');

  try {
    const result = await verifyGroupJoinOtp({
      token,
      displayName,
      phoneE164,
      code,
    });

    sendHtml(
      res,
      renderJoinSuccessPage({
        eventTitle: result.groupTitle,
        payerName: result.payerName,
      }),
    );
  } catch (err) {
    await handleGroupOtpVerifyError(req, res, err, { displayName, phoneE164 });
  }
}

async function handleGroupJoinFormError(
  req: Request,
  res: Response,
  err: unknown,
  form: { displayName: string; countryDial: string; phoneNational: string },
): Promise<void> {
  const token = req.params.token ?? '';
  const { context } = await loadGroupJoinContext(token);
  const csrfToken = createCsrfToken();
  setJoinCookies(res, csrfToken, sessionIdFromRequest(req));

  if (err instanceof AppError && err.code === 'ALREADY_JOINED') {
    sendHtml(
      res,
      renderJoinSuccessPage({
        eventTitle: context?.groupTitle ?? 'Trip',
        payerName: context?.payerName ?? 'Someone',
      }),
      409,
    );
    return;
  }

  if (err instanceof JoinServiceError) {
    if (err.code === 'EVENT_LOCKED') {
      sendHtml(res, renderLockedPage(context?.groupTitle), err.status);
      return;
    }

    sendHtml(
      res,
      renderJoinFormPage({
        token,
        eventTitle: context?.groupTitle ?? 'Trip',
        payerName: context?.payerName ?? 'Someone',
        csrfToken,
        appBaseUrl: appBaseUrl(),
        formActionBase: formActionBase(token),
        hostLine: `${context?.payerName ?? 'Someone'} invited you to a trip`,
        errorMessage: err.message,
        displayName: form.displayName,
        countryDial: form.countryDial,
        phoneNational: form.phoneNational,
      }),
      err.status,
    );
    return;
  }

  throw err;
}

async function handleGroupOtpVerifyError(
  req: Request,
  res: Response,
  err: unknown,
  form: { displayName: string; phoneE164: string },
): Promise<void> {
  const token = req.params.token ?? '';
  const { context } = await loadGroupJoinContext(token);
  const csrfToken = createCsrfToken();
  setJoinCookies(res, csrfToken, sessionIdFromRequest(req));

  if (err instanceof AppError && err.code === 'ALREADY_JOINED') {
    sendHtml(
      res,
      renderJoinSuccessPage({
        eventTitle: context?.groupTitle ?? 'Trip',
        payerName: context?.payerName ?? 'Someone',
      }),
      409,
    );
    return;
  }

  if (err instanceof JoinServiceError) {
    if (err.code === 'EVENT_LOCKED') {
      sendHtml(
        res,
        renderOtpEntryPage({
          token,
          eventTitle: context?.groupTitle ?? 'Trip',
          phoneE164: form.phoneE164,
          displayName: form.displayName,
          csrfToken,
          formActionBase: formActionBase(token),
          lockedMessage: err.message,
        }),
        err.status,
      );
      return;
    }

    sendHtml(
      res,
      renderOtpEntryPage({
        token,
        eventTitle: context?.groupTitle ?? 'Trip',
        phoneE164: form.phoneE164,
        displayName: form.displayName,
        csrfToken,
        formActionBase: formActionBase(token),
        errorMessage: err.message,
      }),
      err.status,
    );
    return;
  }

  if (err instanceof AppError) {
    sendHtml(
      res,
      renderOtpEntryPage({
        token,
        eventTitle: context?.groupTitle ?? 'Trip',
        phoneE164: form.phoneE164,
        displayName: form.displayName,
        csrfToken,
        formActionBase: formActionBase(token),
        errorMessage: err.message,
      }),
      err.statusCode,
    );
    return;
  }

  throw err;
}
