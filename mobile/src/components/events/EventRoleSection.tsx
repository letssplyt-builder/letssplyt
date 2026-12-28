import type { EventListItem } from '@letssplyt/shared/event.types';
import { EventCard } from './EventCard';
import { CollapsibleRoleSection, sectionHeaderLabel } from './CollapsibleRoleSection';

interface EventRoleSectionProps {
  title?: string;
  subtitle?: string;
  titleAccentColor?: string;
  events: EventListItem[];
  emptyMessage: string;
  onEventPress: (eventId: string) => void;
}

export function eventSectionHeaderLabel(title: string, count: number): string {
  return sectionHeaderLabel(title, count);
}

export function EventRoleSection({
  title,
  subtitle,
  titleAccentColor,
  events,
  emptyMessage,
  onEventPress,
}: EventRoleSectionProps) {
  return (
    <CollapsibleRoleSection
      title={title}
      subtitle={subtitle}
      titleAccentColor={titleAccentColor}
      count={events.length}
      itemNoun="event"
      emptyMessage={emptyMessage}
    >
      {events.map((event) => (
        <EventCard
          key={event.id}
          event={event}
          variant="compact"
          onPress={() => onEventPress(event.id)}
        />
      ))}
    </CollapsibleRoleSection>
  );
}
