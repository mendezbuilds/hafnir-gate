import { CompetitionClient } from "@/features/competition/components/CompetitionClient";
import { HAFNIR_COMPETITIONS } from "@/lib/services/leaderboard";

export default function CompetitionPage() {
  return <CompetitionClient initialCompetitions={HAFNIR_COMPETITIONS} />;
}
