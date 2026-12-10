import { createConfig, http } from "wagmi";
import { arbitrum, base, mainnet, optimism, polygon } from "wagmi/chains";
import { coinbaseWallet, injected, walletConnect } from "wagmi/connectors";
import { robinhoodChain } from "@/lib/market-engine/providers/robinhood-rpc";

const projectId = process.env.NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID?.trim();

const connectors = [
  injected({ shimDisconnect: true }),
  coinbaseWallet({ appName: "HAFNIR" }),
  ...(projectId
    ? [
        walletConnect({
          projectId,
          metadata: {
            name: "HAFNIR",
            description: "Connected Digital Finance & Trading Ecosystem",
            url:
              typeof window !== "undefined"
                ? window.location.origin
                : "https://hafnir.io",
            icons: [],
          },
          showQrModal: true,
        }),
      ]
    : []),
];

const robinhoodRpcOverride =
  process.env.NEXT_PUBLIC_ROBINHOOD_RPC_URL?.trim() || undefined;

export const wagmiConfig = createConfig({
  chains: [mainnet, arbitrum, base, optimism, polygon, robinhoodChain],
  connectors,
  transports: {
    [mainnet.id]: http(),
    [arbitrum.id]: http(),
    [base.id]: http(),
    [optimism.id]: http(),
    [polygon.id]: http(),
    [robinhoodChain.id]: http(robinhoodRpcOverride),
  },
  ssr: true,
});
