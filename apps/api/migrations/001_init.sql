-- The Node API writes every table. The Python service only reads.

CREATE TABLE users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL UNIQUE CHECK (email = lower(email)),
  name text NOT NULL,
  password_hash text NOT NULL,
  role text NOT NULL CHECK (role IN ('traveler','manager','support','admin')),
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE refresh_tokens (
  token_hash text PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz
);
CREATE INDEX refresh_tokens_user ON refresh_tokens(user_id);

CREATE TABLE properties (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  manager_id uuid NOT NULL REFERENCES users(id),
  name text NOT NULL,
  city text NOT NULL,
  address text NOT NULL,
  description text NOT NULL,
  scene text NOT NULL DEFAULT 'city' CHECK (scene IN ('beach','hills','palace','city')),
  lat double precision NOT NULL CHECK (lat BETWEEN -90 AND 90),
  lng double precision NOT NULL CHECK (lng BETWEEN -180 AND 180),
  timezone text NOT NULL,
  currency char(3) NOT NULL DEFAULT 'INR',
  stars integer NOT NULL CHECK (stars BETWEEN 1 AND 5),
  guest_score numeric(2,1) CHECK (guest_score BETWEEN 0 AND 5),
  amenities text[] NOT NULL DEFAULT '{}',
  tax_percent numeric(5,2) NOT NULL CHECK (tax_percent BETWEEN 0 AND 50),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','published','suspended')),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX properties_city ON properties(lower(city)) WHERE status = 'published';
CREATE INDEX properties_manager ON properties(manager_id);

CREATE TABLE room_types (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  property_id uuid NOT NULL REFERENCES properties(id),
  name text NOT NULL,
  beds text NOT NULL,
  included_guests integer NOT NULL CHECK (included_guests > 0),
  max_guests integer NOT NULL,
  base_price numeric(12,2) NOT NULL CHECK (base_price > 0),
  extra_guest_price numeric(12,2) NOT NULL DEFAULT 0 CHECK (extra_guest_price >= 0),
  rooms_total integer NOT NULL CHECK (rooms_total > 0),
  UNIQUE (property_id, name),
  CHECK (max_guests >= included_guests)
);

CREATE TABLE cancellation_policies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL UNIQUE,
  free_days integer CHECK (free_days >= 0), -- empty = never free
  fee_percent numeric(5,2) NOT NULL CHECK (fee_percent BETWEEN 0 AND 100)
);

CREATE TABLE rate_plans (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  room_type_id uuid NOT NULL REFERENCES room_types(id),
  name text NOT NULL,
  price_percent numeric(5,2) NOT NULL DEFAULT 100 CHECK (price_percent BETWEEN 10 AND 300),
  breakfast boolean NOT NULL DEFAULT false,
  policy_id uuid NOT NULL REFERENCES cancellation_policies(id),
  active boolean NOT NULL DEFAULT true,
  UNIQUE (room_type_id, name)
);

CREATE TABLE seasons (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  property_id uuid NOT NULL REFERENCES properties(id),
  name text NOT NULL,
  start_on date NOT NULL,
  end_on date NOT NULL,
  percent numeric(5,2) NOT NULL CHECK (percent BETWEEN 10 AND 500),
  CHECK (end_on >= start_on)
);
CREATE INDEX seasons_property ON seasons(property_id, start_on);

CREATE TABLE coupons (
  code text PRIMARY KEY CHECK (code = upper(code)),
  percent numeric(5,2) NOT NULL CHECK (percent > 0 AND percent <= 50),
  valid_until date NOT NULL,
  active boolean NOT NULL DEFAULT true
);

-- One row per room type per night. The last CHECK makes overbooking impossible,
-- even if the program has a mistake.
CREATE TABLE room_nights (
  room_type_id uuid NOT NULL REFERENCES room_types(id),
  night date NOT NULL,
  rooms_total integer NOT NULL CHECK (rooms_total >= 0),
  held integer NOT NULL DEFAULT 0 CHECK (held >= 0),
  booked integer NOT NULL DEFAULT 0 CHECK (booked >= 0),
  price numeric(12,2) CHECK (price > 0), -- set by the manager for this one night
  closed boolean NOT NULL DEFAULT false,
  PRIMARY KEY (room_type_id, night),
  CONSTRAINT no_overbooking CHECK (held + booked <= rooms_total)
);

-- A hold is a reservation with status "held" and an end time.
CREATE TABLE reservations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE,
  traveler_id uuid NOT NULL REFERENCES users(id),
  property_id uuid NOT NULL REFERENCES properties(id),
  room_type_id uuid NOT NULL REFERENCES room_types(id),
  rate_plan_id uuid NOT NULL REFERENCES rate_plans(id),
  check_in date NOT NULL,
  check_out date NOT NULL,
  rooms integer NOT NULL CHECK (rooms > 0),
  guests integer NOT NULL CHECK (guests > 0),
  phone text NOT NULL,
  status text NOT NULL DEFAULT 'held' CHECK (status IN ('held','confirmed','cancelled','expired','completed')),
  held_until timestamptz NOT NULL,
  currency char(3) NOT NULL,
  total numeric(12,2) NOT NULL CHECK (total > 0),
  quote jsonb NOT NULL, -- the exact price lines the traveler agreed to
  free_days integer,    -- policy copied here, so later changes do not affect old bookings
  fee_percent numeric(5,2) NOT NULL,
  idempotency_key text NOT NULL,
  request_hash text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (traveler_id, idempotency_key),
  CHECK (check_out > check_in)
);
CREATE INDEX reservations_traveler ON reservations(traveler_id, check_in);
CREATE INDEX reservations_property ON reservations(property_id, check_in);
CREATE INDEX reservations_hold_end ON reservations(held_until) WHERE status = 'held';

CREATE TABLE guests (
  id bigserial PRIMARY KEY,
  reservation_id uuid NOT NULL REFERENCES reservations(id),
  full_name text NOT NULL,
  is_lead boolean NOT NULL DEFAULT false
);
CREATE INDEX guests_reservation ON guests(reservation_id);

CREATE TABLE reservation_events (
  id bigserial PRIMARY KEY,
  reservation_id uuid NOT NULL REFERENCES reservations(id),
  status text NOT NULL,
  actor_id uuid REFERENCES users(id),
  note text,
  at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX reservation_events_res ON reservation_events(reservation_id, id);

CREATE TABLE payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reservation_id uuid NOT NULL REFERENCES reservations(id),
  provider_ref text NOT NULL UNIQUE,
  amount numeric(12,2) NOT NULL CHECK (amount > 0),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','succeeded','failed','review')),
  note text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX one_open_payment ON payments(reservation_id) WHERE status = 'pending';

CREATE TABLE refunds (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  payment_id uuid NOT NULL UNIQUE REFERENCES payments(id), -- a payment is refunded at most once
  amount numeric(12,2) NOT NULL CHECK (amount > 0),
  reason text NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','succeeded','failed')),
  attempts integer NOT NULL DEFAULT 0,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE webhook_events (
  event_id text PRIMARY KEY,
  received_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE itinerary_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id),
  day date NOT NULL,
  at_time time,
  title text NOT NULL,
  note text
);
CREATE INDEX itinerary_user ON itinerary_items(user_id, day);

-- Outbox: written in the same transaction as the change it reports.
CREATE TABLE notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id),
  message text NOT NULL,
  dedupe_key text NOT NULL UNIQUE,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','sent','failed')),
  attempts integer NOT NULL DEFAULT 0,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX notifications_due ON notifications(next_attempt_at) WHERE status = 'pending';
CREATE INDEX notifications_user ON notifications(user_id, created_at DESC);

CREATE TABLE audit_log (
  id bigserial PRIMARY KEY,
  actor_id uuid REFERENCES users(id),
  action text NOT NULL,
  entity_id text,
  data jsonb NOT NULL DEFAULT '{}',
  request_id text,
  at timestamptz NOT NULL DEFAULT now()
);
