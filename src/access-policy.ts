export type OfficeRole = "owner" | "admin" | "agent" | "finance" | "read_only";
export interface MembershipAccess {
  role: OfficeRole;
  status: "invited" | "active" | "suspended";
}

export function canReadOffice(member: MembershipAccess | null | undefined): boolean {
  return member?.status === "active";
}

export function canWriteProperty(member: MembershipAccess | null | undefined): boolean {
  return canReadOffice(member) &&
    (member.role === "owner" || member.role === "admin" || member.role === "agent");
}

export function canInviteRole(actor: MembershipAccess | null | undefined, targetRole: OfficeRole): boolean {
  if (!canReadOffice(actor) || targetRole === "owner") return false;
  if (actor.role === "owner") return true;
  return actor.role === "admin" && (targetRole === "agent" || targetRole === "read_only");
}

export function canChangeMemberRole(
  actor: MembershipAccess | null | undefined,
  target: MembershipAccess | null | undefined,
  nextRole: OfficeRole
): boolean {
  return canReadOffice(actor) && actor.role === "owner" &&
    canReadOffice(target) && target.role !== "owner" && nextRole !== "owner";
}
