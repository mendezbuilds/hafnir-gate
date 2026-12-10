import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { nativeTokenLaunch } from "@/lib/db/schema";

const DATA_URI_RE =
  /^data:(image\/(?:png|jpeg|jpg|webp|gif));base64,([A-Za-z0-9+/=]+)$/;

export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params;
  if (!id || !id.startsWith("launch_")) {
    return NextResponse.json({ error: "Invalid launch ID" }, { status: 400 });
  }

  const db = getDb();
  const rows = await db
    .select({ imageUrl: nativeTokenLaunch.imageUrl })
    .from(nativeTokenLaunch)
    .where(eq(nativeTokenLaunch.id, id))
    .limit(1);

  const imageUrl = rows[0]?.imageUrl;
  if (!imageUrl) {
    return NextResponse.json({ error: "Image not found" }, { status: 404 });
  }

  const match = DATA_URI_RE.exec(imageUrl);
  if (!match) {
    return NextResponse.redirect(imageUrl);
  }

  const mimeType = match[1] === "image/jpg" ? "image/jpeg" : match[1];
  const bytes = Buffer.from(match[2], "base64");

  return new NextResponse(bytes, {
    status: 200,
    headers: {
      "Content-Type": mimeType,
      "Cache-Control": "public, max-age=31536000, immutable",
    },
  });
}
