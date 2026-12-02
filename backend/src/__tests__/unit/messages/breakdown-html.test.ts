import { describe, expect, it } from '@jest/globals';
import {
  renderBreakdownClosedPage,
  renderBreakdownPage,
} from '../../../modules/messages/templates/breakdown.html';

describe('breakdown.html', () => {
  it('embeds native app URL on pay buttons and uses direct scheme navigation on iOS', () => {
    const html = renderBreakdownPage({
      eventTitle: 'Dinner',
      payerName: 'Alex',
      currency: 'USD',
      rows: [],
      totalLabel: '$42.00',
      viewerShareLabel: '$21.00',
      paymentLinks: [
        {
          label: 'Venmo',
          url: 'https://account.venmo.com/pay?txn=pay&recipients=alex&amount=21.00',
          appUrl: 'venmo://paycharge?txn=pay&recipients=alex&amount=21.00',
          androidIntentUrl:
            'intent://paycharge?txn=pay#Intent;scheme=venmo;package=com.venmo;end',
          isInstruction: false,
        },
      ],
    });

    expect(html).toContain('data-app-url="venmo://paycharge');
    expect(html).toContain('window.location.href = app');
    expect(html).not.toContain('iframe.src = app');
  });

  it('renders earlier unpaid events and combined pay copy', () => {
    const html = renderBreakdownPage({
      eventTitle: 'Dinner',
      payerName: 'Alex',
      currency: 'USD',
      rows: [],
      totalLabel: '$42.00',
      viewerShareLabel: '$21.00',
      earlierDues: [{ eventTitle: 'Brunch', amountLabel: '$12.00' }],
      payTotalLabel: '$33.00',
      paymentLinks: [
        {
          label: 'Venmo',
          url: 'https://account.venmo.com/pay?txn=pay&recipients=alex&amount=33.00',
          isInstruction: false,
        },
      ],
    });

    expect(html).toContain('Also unpaid');
    expect(html).toContain('Brunch');
    expect(html).toContain('$12.00');
    expect(html).toContain('this event + earlier unpaid');
    expect(html).toContain('amount=33.00');
    expect(html).toContain('Settlement in LetsSplyt is still per event');
  });

  it('does not show an earlier-dues section when the list is empty', () => {
    const html = renderBreakdownPage({
      eventTitle: 'Dinner',
      payerName: 'Alex',
      currency: 'USD',
      rows: [],
      totalLabel: '$42.00',
      viewerShareLabel: '$21.00',
      earlierDues: [],
      payTotalLabel: '$21.00',
      paymentLinks: [
        {
          label: 'Venmo',
          url: 'https://account.venmo.com/pay?txn=pay&recipients=alex&amount=21.00',
          isInstruction: false,
        },
      ],
    });

    expect(html).not.toContain('Also unpaid');
    expect(html).not.toContain('this event + earlier unpaid');
    expect(html).toContain('You owe <strong>$21.00</strong> to Alex');
  });

  it('still lists earlier events when there are no payment buttons', () => {
    const html = renderBreakdownPage({
      eventTitle: 'Dinner',
      payerName: 'Alex',
      currency: 'USD',
      rows: [],
      totalLabel: '$42.00',
      viewerShareLabel: '$21.00',
      earlierDues: [{ eventTitle: 'Brunch', amountLabel: '$12.00' }],
      payTotalLabel: '$33.00',
      paymentLinks: [],
    });

    expect(html).toContain('Also unpaid');
    expect(html).toContain('Brunch');
    expect(html).not.toContain('Pay your share');
  });

  it('renders split closed page with event title', () => {
    const html = renderBreakdownClosedPage('Team Dinner');
    expect(html).toContain('Split closed');
    expect(html).toContain('This split has closed');
    expect(html).toContain('Team Dinner');
  });
});
