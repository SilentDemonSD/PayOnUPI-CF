ALTER TABLE orders ADD COLUMN gateway TEXT NOT NULL DEFAULT 'cashfree';

ALTER TABLE orders ADD COLUMN launch TEXT;

ALTER TABLE orders RENAME COLUMN payment_session_id TO reference;

ALTER TABLE payments RENAME COLUMN cf_payment_id TO payment_id;

UPDATE orders SET reference = order_id;
