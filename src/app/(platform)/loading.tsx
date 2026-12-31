import { Loader2 } from "lucide-react";
import { PageContainer } from "@/components/layout/PageContainer";

export default function PlatformLoading() {
  return (
    <PageContainer className="py-16">
      <div className="flex items-center justify-center gap-2.5 text-xs font-mono text-[#96aab6]">
        <Loader2 className="h-4 w-4 animate-spin text-[#19e6a2]" />
        <span>Loading section...</span>
      </div>
    </PageContainer>
  );
}
