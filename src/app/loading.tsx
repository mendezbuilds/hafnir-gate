import { Loader2 } from "lucide-react";

export default function RootLoading() {
  return (
    <div className="flex min-h-[60vh] items-center justify-center px-6 py-16">
      <div className="flex items-center gap-2.5 text-xs font-mono text-[#96aab6]">
        <Loader2 className="h-4 w-4 animate-spin text-[#19e6a2]" />
        <span>Loading HAFNIR...</span>
      </div>
    </div>
  );
}
