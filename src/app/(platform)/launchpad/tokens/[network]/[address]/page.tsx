import { notFound } from "next/navigation";
import { TokenProfileClient } from "@/features/launchpad/components/TokenProfileClient";

export default async function LaunchpadTokenProfilePage(props: {
  params: Promise<{ network: string; address: string }>;
}) {
  const { network, address } = await props.params;
  if (
    network !== "robinhood" &&
    network !== "solana" &&
    network !== "solana-devnet"
  ) {
    notFound();
  }

  return <TokenProfileClient network={network} address={address} />;
}
