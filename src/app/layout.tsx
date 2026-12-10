import type { Metadata } from "next";
import {
  IBM_Plex_Mono,
  Instrument_Serif,
  Plus_Jakarta_Sans,
  Syne,
} from "next/font/google";
import { WalletProviders } from "@/features/wallet/components/WalletProviders";
import "./globals.css";

const plusJakarta = Plus_Jakarta_Sans({
  variable: "--font-plus-jakarta",
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
});

const syne = Syne({
  variable: "--hf-font-editorial",
  subsets: ["latin"],
  weight: ["500", "600", "700"],
});

const instrumentSerif = Instrument_Serif({
  variable: "--hf-font-editorial-serif",
  subsets: ["latin"],
  weight: ["400"],
  style: ["normal", "italic"],
});

const ibmPlexMono = IBM_Plex_Mono({
  variable: "--hf-font-mono",
  subsets: ["latin"],
  weight: ["400", "500", "600"],
});

export const metadata: Metadata = {
  title: "HAFNIR — Connected Digital Finance & Trading",
  description:
    "Unified digital finance and multi-chain trading ecosystem with non-custodial wallet connectivity.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      className={`${plusJakarta.variable} ${syne.variable} ${instrumentSerif.variable} ${ibmPlexMono.variable} dark h-full antialiased`}
    >
      <body className="hafnir-ambient-bg min-h-full flex flex-col selection:bg-[#19e6a2]/25 selection:text-[#6ff7cb]">
        <WalletProviders>{children}</WalletProviders>
      </body>
    </html>
  );
}
