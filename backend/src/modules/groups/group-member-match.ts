export interface MatchablePerson {
  user_id: string | null;
  guest_pii_token: string | null;
  display_name?: string | null;
}

function normalizeToken(value: string | null | undefined): string | null {
  if (value == null) {
    return null;
  }
  const trimmed = String(value).trim();
  return trimmed === '' ? null : trimmed;
}

function normalizedName(value: string | null | undefined): string | null {
  if (value == null) {
    return null;
  }
  const trimmed = value.trim().toLowerCase();
  return trimmed === '' ? null : trimmed;
}

export function memberMatchesParticipant(
  member: MatchablePerson,
  participant: MatchablePerson,
): boolean {
  const memberUserId = normalizeToken(member.user_id);
  const participantUserId = normalizeToken(participant.user_id);
  if (memberUserId && participantUserId && memberUserId === participantUserId) {
    return true;
  }

  const memberGuest = normalizeToken(member.guest_pii_token);
  const participantGuest = normalizeToken(participant.guest_pii_token);
  if (memberGuest && participantGuest && memberGuest === participantGuest) {
    return true;
  }

  return false;
}

export function filterEventsViewerIsOn<T extends { id: string }>(
  events: T[],
  viewer: MatchablePerson,
  participantsByEvent: Map<string, MatchablePerson[]>,
  roster: MatchablePerson[],
): T[] {
  return events.filter((event) =>
    memberIsOnEvent(viewer, participantsByEvent.get(event.id) ?? [], roster),
  );
}

/**
 * True when this group member is on the expense. Prefers user_id / guest_pii_token.
 * Falls back to a unique display_name only when that name appears once on the roster
 * and once among the expense participants.
 */
export function memberIsOnEvent(
  member: MatchablePerson,
  participants: MatchablePerson[],
  roster: MatchablePerson[],
): boolean {
  if (participants.some((participant) => memberMatchesParticipant(member, participant))) {
    return true;
  }

  const name = normalizedName(member.display_name);
  if (!name) {
    return false;
  }

  const membersWithName = roster.filter((row) => normalizedName(row.display_name) === name);
  const participantsWithName = participants.filter(
    (row) => normalizedName(row.display_name) === name,
  );
  return membersWithName.length === 1 && participantsWithName.length === 1;
}
