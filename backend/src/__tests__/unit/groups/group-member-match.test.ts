import { describe, expect, it } from '@jest/globals';
import { memberIsOnEvent, memberMatchesParticipant } from '../../../modules/groups/group-member-match';

describe('memberMatchesParticipant', () => {
  it('matches on user_id', () => {
    expect(
      memberMatchesParticipant(
        { user_id: 'user-1', guest_pii_token: null },
        { user_id: 'user-1', guest_pii_token: null },
      ),
    ).toBe(true);
  });

  it('matches on guest_pii_token', () => {
    expect(
      memberMatchesParticipant(
        { user_id: null, guest_pii_token: 'pii-1' },
        { user_id: null, guest_pii_token: 'pii-1' },
      ),
    ).toBe(true);
  });

  it('does not match on display_name alone', () => {
    expect(
      memberMatchesParticipant(
        { user_id: null, guest_pii_token: null, display_name: 'Sam' },
        { user_id: null, guest_pii_token: null, display_name: 'Sam' },
      ),
    ).toBe(false);
  });
});

describe('memberIsOnEvent', () => {
  const organiser = {
    user_id: 'user-1',
    guest_pii_token: null,
    display_name: 'Alex',
  };
  const sam = {
    user_id: 'user-2',
    guest_pii_token: null,
    display_name: 'Sam',
  };
  const riley = {
    user_id: null,
    guest_pii_token: 'pii-riley',
    display_name: 'Riley',
  };

  it('returns true for members already on the expense', () => {
    const participants = [
      { user_id: 'user-1', guest_pii_token: null, display_name: 'Alex' },
      { user_id: 'user-2', guest_pii_token: null, display_name: 'Sam' },
    ];
    expect(memberIsOnEvent(organiser, participants, [organiser, sam, riley])).toBe(true);
    expect(memberIsOnEvent(sam, participants, [organiser, sam, riley])).toBe(true);
    expect(memberIsOnEvent(riley, participants, [organiser, sam, riley])).toBe(false);
  });

  it('falls back to a unique display_name when ids are missing', () => {
    const unnamed = {
      user_id: null,
      guest_pii_token: null,
      display_name: 'Jordan',
    };
    const participants = [{ user_id: null, guest_pii_token: null, display_name: 'Jordan' }];
    expect(memberIsOnEvent(unnamed, participants, [organiser, unnamed])).toBe(true);
  });

  it('does not fall back when two people share a name', () => {
    const samTwo = { user_id: null, guest_pii_token: null, display_name: 'Sam' };
    const participants = [{ user_id: null, guest_pii_token: null, display_name: 'Sam' }];
    expect(memberIsOnEvent(samTwo, participants, [sam, samTwo])).toBe(false);
  });
});
