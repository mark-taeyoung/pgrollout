INSERT INTO users (id, email, full_name)
VALUES
  (1, 'alice@example.com', 'Alice Example'),
  (2, 'bob@example.com', 'Bob Example')
ON CONFLICT (id) DO NOTHING;

SELECT setval(pg_get_serial_sequence('users', 'id'), COALESCE((SELECT MAX(id) FROM users), 1));

INSERT INTO orders (id, user_id, total_cents, status)
VALUES
  (101, 1, 2500, 'paid'),
  (102, 2, 4900, 'pending')
ON CONFLICT (id) DO NOTHING;

SELECT setval(pg_get_serial_sequence('orders', 'id'), COALESCE((SELECT MAX(id) FROM orders), 1));
