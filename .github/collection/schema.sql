CREATE TABLE IF NOT EXISTS checkouts (
  id TEXT PRIMARY KEY,
  square_order TEXT NOT NULL UNIQUE,
  pickup_at TEXT NOT NULL,
  amount INTEGER NOT NULL CHECK (amount > 0),
  created_at INTEGER NOT NULL,
  state TEXT NOT NULL DEFAULT 'quoted' CHECK(state IN ('quoted','paying','approved','paid','failed')),
  square_payment TEXT,
  started_at INTEGER
);
CREATE INDEX IF NOT EXISTS checkout_slot ON checkouts(pickup_at,state);
CREATE INDEX IF NOT EXISTS checkout_recovery ON checkouts(state,started_at);
CREATE TABLE IF NOT EXISTS collection_activity (
  day TEXT NOT NULL,
  event TEXT NOT NULL,
  source TEXT NOT NULL,
  total INTEGER NOT NULL,
  PRIMARY KEY(day,event,source)
) WITHOUT ROWID;
