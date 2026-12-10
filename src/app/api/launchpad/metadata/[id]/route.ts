import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { getLaunchMetadataById } from "@/lib/services/launchpad";

export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params;
  if (!id || !id.startsWith("launch_")) {
    return NextResponse.json({ error: "Invalid launch ID" }, { status: 400 });
  }

  const metadata = await getLaunchMetadataById(id);
  if (!metadata) {
    return NextResponse.json({ error: "Metadata not found" }, { status: 404 });
  }

  return NextResponse.json(metadata, {
    headers: {
      "Cache-Control": "public, max-age=300",
    },
  });
}
