import { useDb } from "@/app/query";
import { MEMBER_ROLE_LABEL, MEMBER_ROLES, type Entity, type MemberRole } from "@/domain/model";
import { ENTITY_TABLES, listEntities } from "@/repo/entities";
import { memberRoles } from "@/repo/investigations";

export const ROLE_OPTIONS = MEMBER_ROLES.map((value) => ({ value, label: MEMBER_ROLE_LABEL[value] }));

export interface Members {
  entities: Entity[];
  roles: ReadonlyMap<string, MemberRole>;
}

/** Members of an investigation with their roles; shared by its tabs. */
export function useMembers(investigationId: string) {
  return useDb<Members>(
    ["investigation-page", investigationId, "members"],
    async (db) => {
      const [entities, roles] = await Promise.all([
        listEntities(db, { investigationId, limit: 5000 }),
        memberRoles(db, investigationId),
      ]);
      return { entities, roles };
    },
    [...ENTITY_TABLES, "investigation_entity"],
  );
}
