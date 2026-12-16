import type { Role } from "./types";
import { fail } from "./errors";

const rank: Record<Role, number> = { viewer: 1, editor: 2, owner: 3 };

/**
 * Every catalogue-scoped request goes through here. Returns the user's role, or
 * throws 404 (not a member, so we don't reveal the catalogue exists) or 403
 * (member, but the role is too low for this action).
 */
export async function requireRole(db: D1Database, catalogueId: string, userId: string, min: Role): Promise<Role> {
  const row = await db
    .prepare("SELECT role FROM memberships WHERE catalogue_id = ? AND user_id = ?")
    .bind(catalogueId, userId)
    .first<{ role: Role }>();
  if (!row) return fail(404, "Catalogue not found");
  if (rank[row.role] < rank[min]) return fail(403, "You don't have permission to do that");
  return row.role;
}
