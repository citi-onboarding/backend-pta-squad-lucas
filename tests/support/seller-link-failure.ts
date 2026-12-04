import type { Database } from "../../src/shared/database/create-database.js";

// Makes the ephemeral test database refuse every change to a customer's seller
// link, whichever statement tries it. Used to prove that a write failing late
// leaves the earlier writes of the same operation unsaved. Returns a function
// that removes the rule. It only touches the throwaway test database.
export async function rejectSellerLinkChanges(
  database: Database,
): Promise<() => Promise<void>> {
  await database.$executeRawUnsafe(`
    CREATE OR REPLACE FUNCTION reject_seller_link_change() RETURNS trigger AS $$
    BEGIN
      IF TG_OP = 'INSERT' AND NEW.seller_id IS NOT NULL
        OR TG_OP = 'UPDATE' AND NEW.seller_id IS DISTINCT FROM OLD.seller_id THEN
        RAISE EXCEPTION 'seller link change rejected for the test';
      END IF;
      RETURN NEW;
    END;
    $$ LANGUAGE plpgsql
  `);
  await database.$executeRawUnsafe(`
    CREATE TRIGGER reject_seller_link_change
    BEFORE INSERT OR UPDATE ON customers
    FOR EACH ROW EXECUTE FUNCTION reject_seller_link_change()
  `);
  return async () => {
    await database.$executeRawUnsafe(
      "DROP TRIGGER IF EXISTS reject_seller_link_change ON customers",
    );
    await database.$executeRawUnsafe(
      "DROP FUNCTION IF EXISTS reject_seller_link_change()",
    );
  };
}
