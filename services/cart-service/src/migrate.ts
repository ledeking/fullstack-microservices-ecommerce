import type pg from "pg";

export async function migrate(pool: pg.Pool) {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS carts (
      user_id UUID PRIMARY KEY,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS cart_items (
      user_id UUID NOT NULL REFERENCES carts(user_id) ON DELETE CASCADE,
      product_id UUID NOT NULL,
      quantity INTEGER NOT NULL,
      PRIMARY KEY (user_id, product_id)
    );
  `);
}
