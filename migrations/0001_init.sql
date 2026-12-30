CREATE TABLE orders (
	order_id TEXT PRIMARY KEY,
	idempotency_key TEXT NOT NULL UNIQUE,
	amount_paise INTEGER NOT NULL CHECK (amount_paise > 0),
	payer_name TEXT NOT NULL,
	payer_phone TEXT NOT NULL,
	payer_email TEXT,
	note TEXT,
	link_id TEXT,
	payment_session_id TEXT NOT NULL,
	state TEXT NOT NULL CHECK (state IN ('PENDING', 'PAID', 'FAILED', 'EXPIRED', 'MISMATCH')),
	expires_at INTEGER NOT NULL,
	created_at INTEGER NOT NULL,
	updated_at INTEGER NOT NULL
) STRICT;

CREATE INDEX orders_created ON orders (created_at DESC);

CREATE INDEX orders_state_created ON orders (state, created_at);

CREATE TABLE payments (
	cf_payment_id TEXT PRIMARY KEY,
	order_id TEXT NOT NULL REFERENCES orders (order_id),
	status TEXT NOT NULL,
	amount_paise INTEGER NOT NULL,
	method TEXT,
	message TEXT,
	bank_reference TEXT,
	paid_at TEXT
) STRICT;

CREATE INDEX payments_order ON payments (order_id);

CREATE TABLE links (
	id TEXT PRIMARY KEY,
	amount_paise INTEGER NOT NULL CHECK (amount_paise > 0),
	note TEXT,
	expires_at INTEGER NOT NULL,
	single_use INTEGER NOT NULL,
	used_order_id TEXT,
	claimed_at INTEGER,
	revoked INTEGER NOT NULL DEFAULT 0,
	created_at INTEGER NOT NULL
) STRICT;

CREATE TABLE login_attempts (
	ip TEXT NOT NULL,
	at INTEGER NOT NULL
) STRICT;

CREATE INDEX login_attempts_ip_at ON login_attempts (ip, at);
