-- Additive: picker uses major type `transport` (docs/14-Groups.md §9). Do not remove existing slugs.

ALTER TABLE public.events
  DROP CONSTRAINT IF EXISTS events_category_check;

ALTER TABLE public.events
  ADD CONSTRAINT events_category_check CHECK (
    category IS NULL OR category IN (
      'food',
      'drinks',
      'coffee',
      'groceries',
      'snacks',
      'accommodation',
      'hotel',
      'airbnb',
      'flight',
      'train',
      'bus',
      'ferry',
      'car_rental',
      'taxi',
      'rideshare',
      'fuel',
      'parking',
      'tolls',
      'activities',
      'tickets',
      'nightlife',
      'shopping',
      'gifts',
      'insurance',
      'fees',
      'tips',
      'other',
      'transport'
    )
  );
