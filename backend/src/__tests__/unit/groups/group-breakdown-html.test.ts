import { describe, expect, it } from '@jest/globals';
import { filterEventsViewerIsOn } from '../../../modules/groups/group-member-match';
import { renderGroupBreakdownPage } from '../../../modules/groups/templates/group-breakdown.html';
import { payAmountWithPrior } from '../../../modules/messages/prior-outstanding';

const ROSTER = [
  { user_id: 'payer', guest_pii_token: null, display_name: 'Alex' },
  { user_id: 'sam', guest_pii_token: null, display_name: 'Sam' },
];

describe('filterEventsViewerIsOn', () => {
  it('omits events the viewer is not on', () => {
    const events = [
      { id: 'hotel', title: 'Hotel' },
      { id: 'dinner', title: 'Dinner' },
    ];
    const participantsByEvent = new Map([
      [
        'hotel',
        [
          { user_id: 'payer', guest_pii_token: null, display_name: 'Alex' },
          { user_id: 'sam', guest_pii_token: null, display_name: 'Sam' },
        ],
      ],
      ['dinner', [{ user_id: 'payer', guest_pii_token: null, display_name: 'Alex' }]],
    ]);

    const visible = filterEventsViewerIsOn(
      events,
      { user_id: 'sam', guest_pii_token: null, display_name: 'Sam' },
      participantsByEvent,
      ROSTER,
    );

    expect(visible.map((event) => event.id)).toEqual(['hotel']);
  });
});

describe('renderGroupBreakdownPage', () => {
  const html = renderGroupBreakdownPage({
    groupTitle: 'Tahoe',
    payerName: 'Alex',
    currency: 'USD',
    events: [
      {
        title: 'Hotel',
        rows: [
          {
            displayName: 'Alex',
            itemSummary: null,
            amountLabel: '$50.00',
            isViewer: false,
            isOrganiser: true,
          },
          {
            displayName: 'Sam',
            itemSummary: 'Room',
            amountLabel: '$80.00',
            isViewer: true,
            isOrganiser: false,
          },
        ],
      },
    ],
    groupTotalLabel: '$80.00',
    viewerShareLabel: '$80.00',
    paymentLinks: [{ label: 'Venmo', url: 'https://venmo.com/pay', isInstruction: false }],
    earlierDues: [{ eventTitle: 'Brunch', amountLabel: '$12.00' }],
    payTotalLabel: '$92.00',
  });

  it('includes an organiser row', () => {
    expect(html).toContain('Alex (organiser)');
  });

  it('shows combined pay_amount including earlier unpaid', () => {
    expect(payAmountWithPrior(80, [{ eventId: 'e1', eventTitle: 'Brunch', amount: 12 }], 'USD')).toBe(
      92,
    );
    expect(html).toContain('$92.00');
    expect(html).toContain('this trip + earlier unpaid');
    expect(html).toContain('Brunch');
  });

  it('does not include phone numbers in HTML', () => {
    expect(html).not.toMatch(/\+\d{8,}/);
    expect(html.toLowerCase()).not.toContain('e.164');
  });
});
