import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { requireNotSuspended } from "@/lib/auth/authorization";
import { getServerSession } from "@/lib/auth/session";
import { unlinkWalletForUser } from "@/lib/wallet/service";

export async function DELETE(
  _request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const session = await getServerSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const authz = await requireNotSuspended(session.user.id);
  if (!authz.ok) {
    return NextResponse.json({ error: authz.error }, { status: authz.status });
  }

  const { id } = await context.params;
  const result = await unlinkWalletForUser({
    userId: session.user.id,
    walletId: id,
  });

  if (!result.ok) {
    return NextResponse.json(
      { error: result.error },
      { status: result.status },
    );
  }

  return NextResponse.json({ deleted: true });
}
