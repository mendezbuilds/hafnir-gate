import { Suspense } from "react";
import { ArenaRoomClient } from "@/features/arena/components/ArenaRoomClient";

export default function ArenaPage() {
  return (
    <Suspense fallback={null}>
      <ArenaRoomClient />
    </Suspense>
  );
}
