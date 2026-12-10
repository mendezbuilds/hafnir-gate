import { Wallet } from "lucide-react";

export type WalletTileId =
  | "metamask"
  | "phantom"
  | "solflare"
  | "okx"
  | "coinbase"
  | "walletconnect";

export function WalletIcon({
  id,
  className = "h-6 w-6",
}: {
  id: WalletTileId;
  className?: string;
}) {
  if (id === "metamask") {
    return (
      <svg viewBox="0 0 24 24" className={className} fill="none" aria-hidden="true">
        <path d="M20.5 3.5L13.2 8.9L14.6 5.7L20.5 3.5Z" fill="#E17726" />
        <path d="M3.5 3.5L10.7 9L9.4 5.7L3.5 3.5Z" fill="#E27625" />
        <path d="M17.9 15.8L16 18.8L20.1 19.9L21.3 15.9L17.9 15.8Z" fill="#E27625" />
        <path d="M2.7 15.9L3.9 19.9L8 18.8L6.1 15.8L2.7 15.9Z" fill="#E27625" />
        <path d="M7.8 10.9L6.6 12.7L10.7 12.9L10.5 8.5L7.8 10.9Z" fill="#E27625" />
        <path d="M16.2 10.9L13.4 8.4L13.3 12.9L17.4 12.7L16.2 10.9Z" fill="#E27625" />
        <path d="M8 18.8L10.5 17.6L8.3 15.9L8 18.8Z" fill="#E27625" />
        <path d="M13.5 17.6L16 18.8L15.7 15.9L13.5 17.6Z" fill="#E27625" />
      </svg>
    );
  }

  if (id === "phantom") {
    return (
      <svg viewBox="0 0 24 24" className={className} fill="none" aria-hidden="true">
        <rect x="2" y="2" width="20" height="20" rx="6" fill="#AB9FF2" />
        <path
          d="M17.5 11.4C17.5 8.2 14.9 6 11.8 6C8.5 6 6 8.7 6 12.1C6 15.3 8.1 17.5 10.2 17.5C11.4 17.5 12.2 16.6 12.7 16.6C13.2 16.6 13.7 17.4 14.8 17.4C16.2 17.4 17.5 15.2 17.5 11.4Z"
          fill="#FFFFFF"
        />
        <circle cx="10.4" cy="11.2" r="1.1" fill="#3C315B" />
        <circle cx="13.8" cy="11.2" r="1.1" fill="#3C315B" />
      </svg>
    );
  }

  if (id === "okx") {
    return (
      <svg viewBox="0 0 24 24" className={className} fill="none" aria-hidden="true">
        <rect x="2" y="2" width="20" height="20" rx="5" fill="#101417" stroke="#303940" />
        <rect x="6" y="6" width="3.5" height="3.5" rx="0.6" fill="#FFFFFF" />
        <rect x="14.5" y="6" width="3.5" height="3.5" rx="0.6" fill="#FFFFFF" />
        <rect x="10.25" y="10.25" width="3.5" height="3.5" rx="0.6" fill="#FFFFFF" />
        <rect x="6" y="14.5" width="3.5" height="3.5" rx="0.6" fill="#FFFFFF" />
        <rect x="14.5" y="14.5" width="3.5" height="3.5" rx="0.6" fill="#FFFFFF" />
      </svg>
    );
  }

  if (id === "coinbase") {
    return (
      <svg viewBox="0 0 24 24" className={className} fill="none" aria-hidden="true">
        <circle cx="12" cy="12" r="10" fill="#0052FF" />
        <path
          d="M12 6.5C8.96 6.5 6.5 8.96 6.5 12C6.5 15.04 8.96 17.5 12 17.5C14.7 17.5 16.95 15.55 17.41 12.98H13.9C13.52 13.78 12.82 14.3 12 14.3C10.73 14.3 9.7 13.27 9.7 12C9.7 10.73 10.73 9.7 12 9.7C12.82 9.7 13.52 10.22 13.9 11.02H17.41C16.95 8.45 14.7 6.5 12 6.5Z"
          fill="#FFFFFF"
        />
      </svg>
    );
  }

  if (id === "walletconnect") {
    return (
      <svg viewBox="0 0 24 24" className={className} fill="none" aria-hidden="true">
        <path
          d="M6.8 9.2C9.7 6.3 14.3 6.3 17.2 9.2L17.6 9.6C17.8 9.8 17.8 10.1 17.6 10.3L16.3 11.6C16.2 11.7 16 11.7 15.9 11.6L15.4 11.1C13.5 9.2 10.5 9.2 8.6 11.1L8.1 11.6C8 11.7 7.8 11.7 7.7 11.6L6.4 10.3C6.2 10.1 6.2 9.8 6.4 9.6L6.8 9.2ZM19.6 12L20.7 13.1C20.9 13.3 20.9 13.6 20.7 13.8L15.5 19C15.3 19.2 15 19.2 14.8 19L12.1 16.3C12 16.2 11.9 16.2 11.9 16.3L9.2 19C9 19.2 8.7 19.2 8.5 19L3.3 13.8C3.1 13.6 3.1 13.3 3.3 13.1L4.4 12C4.6 11.8 4.9 11.8 5.1 12L7.8 14.7C7.9 14.8 8 14.8 8 14.7L10.7 12C10.9 11.8 11.2 11.8 11.4 12L14.1 14.7C14.2 14.8 14.3 14.8 14.3 14.7L17 12C17.2 11.8 17.5 11.8 17.7 12H19.6Z"
          fill="#3B99FC"
        />
      </svg>
    );
  }

  if (id === "solflare") {
    return (
      <svg viewBox="0 0 24 24" className={className} fill="none" aria-hidden="true">
        <rect x="2" y="2" width="20" height="20" rx="6" fill="#FC7226" />
        <path
          d="M15.8 8.3C14.6 7.3 12.9 7 11.1 7.6C8.9 8.3 7.6 10.2 8.2 12C8.6 13.2 9.8 13.8 11.6 14.1C13 14.3 13.7 14.6 13.9 15.2C14.1 15.9 13.4 16.7 12.2 17C10.9 17.3 9.7 16.9 8.9 16.1L7.5 17.5C8.7 18.7 10.5 19.2 12.5 18.7C14.9 18.1 16.3 16.2 15.8 14.3C15.4 12.9 14.1 12.2 12.1 11.9C10.8 11.7 10.2 11.4 10 10.8C9.8 10.1 10.5 9.4 11.6 9.1C12.7 8.8 13.7 9.1 14.4 9.7L15.8 8.3Z"
          fill="#FFFFFF"
        />
      </svg>
    );
  }

  return <Wallet className={className} />;
}
