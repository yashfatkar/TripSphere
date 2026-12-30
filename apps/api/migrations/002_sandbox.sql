-- These two tables stand in for an outside payment company. In a real product
-- they would live on that company's servers, not here.
CREATE TABLE sandbox_charges (
  ref text PRIMARY KEY,
  amount numeric(12,2) NOT NULL,
  currency char(3) NOT NULL,
  status text NOT NULL DEFAULT 'created' CHECK (status IN ('created','succeeded','failed')),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE sandbox_refunds (
  refund_id uuid PRIMARY KEY, -- the same id twice is one refund
  ref text NOT NULL REFERENCES sandbox_charges(ref),
  amount numeric(12,2) NOT NULL
);
