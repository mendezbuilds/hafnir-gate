import { NextResponse } from "next/server";
import { and, eq, notInArray } from "drizzle-orm";
import { requireNotSuspended } from "@/lib/auth/authorization";
import { getServerSession } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { arenaQuestCompletion, arenaSpecialQuest } from "@/lib/db/schema";

export async function POST(
  _request: Request,
  context: { params: Promise<{ slug: string }> },
) {
  const session = await getServerSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const susp = await requireNotSuspended(session.user.id);
  if (!susp.ok) {
    return NextResponse.json({ error: susp.error }, { status: susp.status });
  }

  const { slug } = await context.params;
  const db = getDb();

  const quest = await db.query.arenaSpecialQuest?.findFirst?.({
    where: eq(arenaSpecialQuest.slug, slug),
  });
  if (!quest) {
    return NextResponse.json({ error: "Quest not found" }, { status: 404 });
  }

  if (
    quest.economicsStatus !== "configured" ||
    !quest.fundedPoolActive ||
    !quest.usdcRewardUsd
  ) {
    return NextResponse.json(
      {
        error:
          "USDC reward economics for this Special Quest are not yet funded or activated.",
      },
      { status: 409 },
    );
  }

  const claimed = await db
    .update(arenaQuestCompletion)
    .set({
      claimStatus: "requested",
      claimedAt: new Date(),
    })
    .where(
      and(
        eq(arenaQuestCompletion.userId, session.user.id),
        eq(arenaQuestCompletion.questId, quest.id),
        eq(arenaQuestCompletion.completed, true),
        notInArray(arenaQuestCompletion.claimStatus, ["requested", "paid"]),
      ),
    )
    .returning({
      id: arenaQuestCompletion.id,
      claimStatus: arenaQuestCompletion.claimStatus,
      usdcRewardUsd: arenaQuestCompletion.usdcRewardUsd,
    });

  if (claimed.length === 0) {
    const completion = await db.query.arenaQuestCompletion?.findFirst?.({
      where: and(
        eq(arenaQuestCompletion.userId, session.user.id),
        eq(arenaQuestCompletion.questId, quest.id),
      ),
    });

    if (!completion || !completion.completed) {
      return NextResponse.json(
        { error: "Quest requirements not yet completed" },
        { status: 400 },
      );
    }

    if (
      completion.claimStatus === "paid" ||
      completion.claimStatus === "requested"
    ) {
      return NextResponse.json(
        { error: `Reward already ${completion.claimStatus}` },
        { status: 409 },
      );
    }

    return NextResponse.json(
      { error: "Unable to claim quest reward" },
      { status: 409 },
    );
  }

  return NextResponse.json({
    ok: true,
    questSlug: slug,
    claimStatus: claimed[0].claimStatus,
    usdcRewardUsd: claimed[0].usdcRewardUsd,
  });
}
