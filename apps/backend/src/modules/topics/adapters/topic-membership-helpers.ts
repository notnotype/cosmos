import type { Prisma } from "@prisma/client";

export async function appendTopicMembershipRevision(
    tx: Prisma.TransactionClient,
    input: {
        membershipId: string;
        role: string;
        reason: string | null;
        actor: string | null;
        tombstone: boolean;
    },
): Promise<void> {
    const latest = await tx.topicMembershipRevision.findFirst({
        where: { membershipId: input.membershipId },
        orderBy: { revision: "desc" },
        select: { revision: true },
    });
    const created = await tx.topicMembershipRevision.create({
        data: {
            membershipId: input.membershipId,
            revision: (latest?.revision ?? 0) + 1,
            role: input.role,
            reason: input.reason,
            actorJson: input.actor == null ? null : JSON.stringify(input.actor),
            tombstone: input.tombstone,
        },
    });
    await tx.topicMembership.update({
        where: { id: input.membershipId },
        data: { currentRevisionId: created.id },
    });
}
