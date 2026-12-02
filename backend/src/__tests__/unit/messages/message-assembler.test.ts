import { describe, expect, it } from '@jest/globals';
import {
  assembleParticipantMessage,
  buildStandardOpeningLine,
} from '../../../modules/messages/message-assembler';
import { SMS_SINGLE_SEGMENT_LIMIT } from '../../../modules/messages/compact-sms';

describe('buildStandardOpeningLine', () => {
  it('follows the fixed greeting format', () => {
    expect(buildStandardOpeningLine('Bob', 'Dinner', 'Alex Host')).toBe(
      'Hi Bob!! Here is your share from Dinner organized by Alex Host.',
    );
  });
});

describe('assembleParticipantMessage', () => {
  const baseParams = {
    aiGreeting: 'Hi Bob!! Here is your share from Dinner organized by Alex Host.',
    displayName: 'Bob',
    payerDisplayName: 'Alex Host',
    amountOwed: 24.5,
    currency: 'USD',
    locale: 'en-US',
    eventName: 'Dinner',
    payerHandles: [
      { provider: 'venmo' as const, handle_value: '@alex-host' },
      { provider: 'paypal' as const, handle_value: 'paypal.me/alexhost' },
    ],
    supportedMethods: ['venmo', 'paypal'] as Array<'venmo' | 'paypal'>,
    isRegistered: false,
    breakdownUrl: 'https://letssplyt.app/s/abc123token',
  };

  it('uses compact single-link SMS under 160 characters', () => {
    const result = assembleParticipantMessage({
      ...baseParams,
      channel: 'sms',
    });

    expect(result.messageText.length).toBeLessThanOrEqual(SMS_SINGLE_SEGMENT_LIMIT);
    expect(result.messageText).toContain('$24.50');
    expect(result.messageText).toContain('Your share for Dinner paid by Alex');
    expect(result.messageText).toContain('Pay: https://letssplyt.app/s/abc123token');
    expect(result.messageText).not.toContain('Pay here:');
    expect(result.messageText).not.toContain('Venmo:');
    expect(result.paymentLinks).toHaveLength(2);
  });

  it('keeps full payment links in WhatsApp messages', () => {
    const result = assembleParticipantMessage({
      ...baseParams,
      channel: 'whatsapp',
      breakdownUrl: 'https://letssplyt.app/split/abc123token',
    });

    expect(result.messageText).toContain('Your share is $24.50');
    expect(result.messageText).toContain('See full split: https://letssplyt.app/split/abc123token');
    expect(result.messageText).toContain('Pay here:');
    expect(result.messageText).toContain('Venmo:');
    expect(result.messageText).toContain('PayPal:');
  });

  it('includes revision prefix in compact SMS', () => {
    const result = assembleParticipantMessage({
      ...baseParams,
      channel: 'sms',
      isRegistered: true,
      revisionLeadIn: 'Your share has been updated.',
    });

    expect(result.messageText.startsWith('Your share has been updated.')).toBe(true);
    expect(result.messageText.length).toBeLessThanOrEqual(SMS_SINGLE_SEGMENT_LIMIT);
  });

  it('keeps compact SMS to this event and puts the combined amount on payment links', () => {
    const result = assembleParticipantMessage({
      ...baseParams,
      channel: 'sms',
      priorOutstanding: [{ eventId: 'evt-brunch', eventTitle: 'Brunch', amount: 10 }],
    });

    expect(result.messageText).toContain('$24.50');
    expect(result.messageText).not.toContain('Also unpaid');
    expect(result.messageText).not.toContain('Brunch');
    expect(result.messageText.length).toBeLessThanOrEqual(SMS_SINGLE_SEGMENT_LIMIT);
    expect(result.paymentLinks[0]?.url).toContain('amount=34.50');
    expect(result.paymentLinks[0]?.url).toContain('Dinner%20%2B%20earlier');
  });

  it('lists earlier unpaid events and combined total on WhatsApp', () => {
    const result = assembleParticipantMessage({
      ...baseParams,
      channel: 'whatsapp',
      priorOutstanding: [
        { eventId: 'evt-brunch', eventTitle: 'Brunch', amount: 10 },
        { eventId: 'evt-drinks', eventTitle: 'Drinks', amount: 5.25 },
      ],
    });

    expect(result.messageText).toContain('Your share is $24.50');
    expect(result.messageText).toContain('Also unpaid from earlier:');
    expect(result.messageText).toContain('Brunch: $10.00');
    expect(result.messageText).toContain('Drinks: $5.25');
    expect(result.messageText).toContain('Total to pay: $39.75');
    expect(result.paymentLinks[0]?.url).toContain('amount=39.75');
    expect(result.paymentLinks[1]?.url).toContain('/39.75');
  });

  it('omits the earlier-dues block on WhatsApp when there are none', () => {
    const result = assembleParticipantMessage({
      ...baseParams,
      channel: 'whatsapp',
    });

    expect(result.messageText).not.toContain('Also unpaid');
    expect(result.messageText).not.toContain('Total to pay:');
    expect(result.paymentLinks[0]?.url).toContain('amount=24.50');
  });

  it('strips prompt-injection characters from earlier event titles on WhatsApp', () => {
    const result = assembleParticipantMessage({
      ...baseParams,
      channel: 'whatsapp',
      priorOutstanding: [
        { eventId: 'evt-bad', eventTitle: 'Brunch\n|ignore `this`', amount: 10 },
      ],
    });

    expect(result.messageText).toContain('Brunch ignore this: $10.00');
    expect(result.messageText).not.toContain('|ignore');
    expect(result.messageText).not.toContain('`this`');
  });

  it('keeps a revision SMS compact when earlier dues exist', () => {
    const result = assembleParticipantMessage({
      ...baseParams,
      channel: 'sms',
      isRegistered: true,
      revisionLeadIn: 'Your share has been updated.',
      priorOutstanding: [{ eventId: 'evt-brunch', eventTitle: 'Brunch', amount: 10 }],
    });

    expect(result.messageText.startsWith('Your share has been updated.')).toBe(true);
    expect(result.messageText).toContain('$24.50');
    expect(result.messageText).not.toContain('Brunch');
    expect(result.messageText.length).toBeLessThanOrEqual(SMS_SINGLE_SEGMENT_LIMIT);
    expect(result.paymentLinks[0]?.url).toContain('amount=34.50');
  });
});
