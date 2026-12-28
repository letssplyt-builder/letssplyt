import { formatCurrency } from '../../infrastructure/security';
import { supabaseAdmin } from '../../infrastructure/supabase';
import { getPaymentConfigForPhone } from '../../config/payment-methods.config';
import { getHandles } from '../profile/profile.service';
import { buildPaymentLinkTargets } from '@letssplyt/shared/paymentLinks';
import type { PaymentProvider } from '@letssplyt/shared/profile.types';
import { loadParticipantItemNames } from '../messages/messages.service';
import { resolveParticipantPhoneContext } from '../messages/participant-phone';
import { isBreakdownLinkClosed } from '../messages/breakdown-token-expiry';
import {
  loadPriorOutstandingByParticipantId,
  outstandingShareForPayLink,
  payAmountWithPrior,
  paymentEventNameForLinks,
} from '../messages/prior-outstanding';
import {
  renderBreakdownClosedPage,
  renderBreakdownNotFoundPage,
  type BreakdownPaymentLink,
  type BreakdownRow,
} from '../messages/templates/breakdown.html';
import { filterEventsViewerIsOn } from './group-member-match';
import {
  renderGroupBreakdownPage,
  type GroupBreakdownEventSection,
} from './templates/group-breakdown.html';

interface ViewerMember {
  id: string;
  group_id: string;
  display_name: string;
  amount_owed: number | null;
  user_id: string | null;
  guest_pii_token: string | null;
  country_code: string | null;
  join_method: string;
  payment_status: string | null;
}

interface EventParticipantRow {
  id: string;
  event_id: string;
  display_name: string;
  amount_owed: number | null;
  user_id: string | null;
  guest_pii_token: string | null;
}

async function fetchViewerByToken(token: string): Promise<ViewerMember | null> {
  const { data, error } = await supabaseAdmin
    .from('group_members')
    .select(
      'id, group_id, display_name, amount_owed, user_id, guest_pii_token, country_code, join_method, payment_status',
    )
    .eq('breakdown_token', token)
    .maybeSingle();

  if (error || !data) {
    return null;
  }

  return data as ViewerMember;
}

export async function renderGroupSplitBreakdownHtml(
  token: string,
): Promise<{ html: string; status: number }> {
  const viewer = await fetchViewerByToken(token);
  if (!viewer) {
    return { html: renderBreakdownNotFoundPage(), status: 404 };
  }

  const { data: groupRow, error: groupError } = await supabaseAdmin
    .from('groups')
    .select('id, title, payer_id, currency, deleted_at, fully_settled_at')
    .eq('id', viewer.group_id)
    .is('deleted_at', null)
    .maybeSingle();

  if (groupError || !groupRow) {
    return { html: renderBreakdownNotFoundPage(), status: 404 };
  }

  if (isBreakdownLinkClosed(groupRow.fully_settled_at as string | null)) {
    return {
      html: renderBreakdownClosedPage(groupRow.title as string),
      status: 200,
    };
  }

  const { data: payer, error: payerError } = await supabaseAdmin
    .from('users')
    .select('display_name')
    .eq('id', groupRow.payer_id as string)
    .maybeSingle();

  if (payerError || !payer) {
    return { html: renderBreakdownNotFoundPage(), status: 404 };
  }

  const { data: memberRows, error: membersError } = await supabaseAdmin
    .from('group_members')
    .select('id, user_id, guest_pii_token, display_name')
    .eq('group_id', viewer.group_id)
    .order('created_at', { ascending: true });

  if (membersError || !memberRows?.length) {
    return { html: renderBreakdownNotFoundPage(), status: 404 };
  }

  const roster = memberRows as Array<{
    id: string;
    user_id: string | null;
    guest_pii_token: string | null;
    display_name: string;
  }>;

  const { data: eventRows, error: eventError } = await supabaseAdmin
    .from('events')
    .select('id, title, created_at')
    .eq('group_id', viewer.group_id)
    .is('deleted_at', null)
    .order('created_at', { ascending: true });

  if (eventError) {
    return { html: renderBreakdownNotFoundPage(), status: 404 };
  }

  const events = (eventRows ?? []) as Array<{ id: string; title: string }>;
  const eventIds = events.map((event) => event.id);

  const { data: participantRows, error: participantsError } = eventIds.length
    ? await supabaseAdmin
        .from('participants')
        .select('id, event_id, display_name, amount_owed, user_id, guest_pii_token')
        .in('event_id', eventIds)
        .order('created_at', { ascending: true })
    : { data: [] as EventParticipantRow[], error: null };

  if (participantsError) {
    return { html: renderBreakdownNotFoundPage(), status: 404 };
  }

  const participants = (participantRows ?? []) as EventParticipantRow[];
  const participantsByEvent = new Map<string, EventParticipantRow[]>();
  for (const event of events) {
    participantsByEvent.set(event.id, []);
  }
  for (const row of participants) {
    const list = participantsByEvent.get(row.event_id) ?? [];
    list.push(row);
    participantsByEvent.set(row.event_id, list);
  }

  const viewerEvents = filterEventsViewerIsOn(
    events,
    viewer,
    participantsByEvent,
    roster,
  );

  const currency = (groupRow.currency as string) ?? 'USD';
  const locale = 'en-US';
  const payerId = groupRow.payer_id as string;

  const sections: GroupBreakdownEventSection[] = [];
  for (const event of viewerEvents) {
    const itemNamesByParticipant = await loadParticipantItemNames(event.id);
    const rows: BreakdownRow[] = (participantsByEvent.get(event.id) ?? []).map((row) => {
      const amount = row.amount_owed;
      const itemNames = itemNamesByParticipant.get(row.id) ?? [];
      return {
        displayName: row.display_name,
        itemSummary: itemNames.length > 0 ? itemNames.join(', ') : null,
        amountLabel: amount !== null ? formatCurrency(Number(amount), currency, locale) : '—',
        isViewer:
          (viewer.user_id != null && row.user_id === viewer.user_id) ||
          (viewer.guest_pii_token != null &&
            row.guest_pii_token === viewer.guest_pii_token) ||
          row.display_name === viewer.display_name,
        isOrganiser: row.user_id === payerId,
      };
    });
    sections.push({ title: event.title, rows });
  }

  const viewerAmount =
    viewer.amount_owed !== null ? Number(viewer.amount_owed) : null;
  const currentOutstanding = outstandingShareForPayLink(
    viewerAmount,
    viewer.payment_status,
  );

  const priorByParticipant = await loadPriorOutstandingByParticipantId({
    payerId,
    currency,
    excludeGroupId: viewer.group_id,
    participants: [
      {
        participantId: viewer.id,
        userId: viewer.user_id,
        guestPiiToken: viewer.guest_pii_token,
      },
    ],
  });
  const earlierDues = priorByParticipant.get(viewer.id) ?? [];
  const payAmount = payAmountWithPrior(currentOutstanding, earlierDues, currency);

  const paymentLinks: BreakdownPaymentLink[] = [];
  if (payAmount > 0) {
    const phoneContext = await resolveParticipantPhoneContext({
      user_id: viewer.user_id,
      guest_pii_token: viewer.guest_pii_token,
      country_code: viewer.country_code,
      join_method: viewer.join_method,
    });
    const paymentConfig = getPaymentConfigForPhone(
      phoneContext.phoneE164 ?? '+1',
      phoneContext.resolvedCountry,
    );
    const payerHandles = await getHandles(payerId);
    const providerLabels: Record<PaymentProvider, string> = {
      venmo: 'Venmo',
      paypal: 'PayPal',
      cashapp: 'Cash App',
      zelle: 'Zelle',
      wise: 'Wise',
      upi: 'UPI',
      bank_transfer: 'Bank transfer',
      other: 'Other',
    };
    const payEventName = paymentEventNameForLinks(
      groupRow.title as string,
      earlierDues.length,
    );
    for (const handle of payerHandles) {
      if (!paymentConfig.supportedMethods.includes(handle.provider)) {
        continue;
      }
      const targets = buildPaymentLinkTargets({
        provider: handle.provider,
        handleValue: handle.handle_value,
        amountMajorUnits: payAmount,
        eventName: payEventName,
      });
      if (!targets) {
        continue;
      }
      paymentLinks.push({
        label: providerLabels[handle.provider],
        url: targets.webUrl,
        appUrl: targets.appUrl,
        androidIntentUrl: targets.androidIntentUrl,
        isInstruction: Boolean(targets.isInstruction),
      });
    }
  }

  const html = renderGroupBreakdownPage({
    groupTitle: groupRow.title as string,
    payerName: payer.display_name as string,
    currency,
    events: sections,
    groupTotalLabel:
      viewerAmount !== null ? formatCurrency(viewerAmount, currency, locale) : formatCurrency(0, currency, locale),
    viewerShareLabel:
      viewerAmount !== null ? formatCurrency(viewerAmount, currency, locale) : null,
    paymentLinks,
    earlierDues: earlierDues.map((item) => ({
      eventTitle: item.eventTitle,
      amountLabel: formatCurrency(item.amount, currency, locale),
    })),
    payTotalLabel: payAmount > 0 ? formatCurrency(payAmount, currency, locale) : null,
  });

  return { html, status: 200 };
}
