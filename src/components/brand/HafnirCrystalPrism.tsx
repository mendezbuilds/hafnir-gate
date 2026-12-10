import { cn } from "@/lib/utils";

interface HafnirCrystalPrismProps {
  className?: string;
}

/**
 * Faceted obsidian and emerald-ice glass "H" prism artwork for the HAFNIR Ecosystem hero banner.
 */
export function HafnirCrystalPrism({ className }: HafnirCrystalPrismProps) {
  return (
    <div
      aria-hidden="true"
      className={cn("pointer-events-none relative select-none", className)}
    >
      {/* Ambient emerald-ice backlight */}
      <div className="absolute inset-0 rounded-full bg-[radial-gradient(circle_at_58%_48%,rgba(25,230,162,0.34),rgba(16,120,90,0.12)_48%,transparent_72%)] blur-2xl" />

      <svg
        viewBox="0 0 360 220"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className="relative h-full w-full drop-shadow-[0_20px_40px_rgba(0,0,0,0.85)]"
      >
        <defs>
          <linearGradient id="prism-ray-1" x1="60" y1="200" x2="320" y2="20" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#19e6a2" stopOpacity="0" />
            <stop offset="45%" stopColor="#19e6a2" stopOpacity="0.18" />
            <stop offset="100%" stopColor="#84fbe0" stopOpacity="0" />
          </linearGradient>

          <linearGradient id="prism-left-face" x1="125" y1="26" x2="175" y2="195" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#84fbe0" stopOpacity="0.55" />
            <stop offset="35%" stopColor="#123830" stopOpacity="0.88" />
            <stop offset="100%" stopColor="#071512" stopOpacity="0.96" />
          </linearGradient>

          <linearGradient id="prism-left-bevel" x1="108" y1="36" x2="145" y2="188" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#d9fff4" stopOpacity="0.78" />
            <stop offset="40%" stopColor="#19e6a2" stopOpacity="0.35" />
            <stop offset="100%" stopColor="#091b17" stopOpacity="0.92" />
          </linearGradient>

          <linearGradient id="prism-bridge" x1="158" y1="126" x2="256" y2="74" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#0d2922" stopOpacity="0.95" />
            <stop offset="52%" stopColor="#2df0b1" stopOpacity="0.52" />
            <stop offset="100%" stopColor="#c9fff0" stopOpacity="0.82" />
          </linearGradient>

          <linearGradient id="prism-right-face" x1="230" y1="14" x2="292" y2="205" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#e6fff8" stopOpacity="0.85" />
            <stop offset="30%" stopColor="#25e8a7" stopOpacity="0.52" />
            <stop offset="72%" stopColor="#0c2620" stopOpacity="0.92" />
            <stop offset="100%" stopColor="#05110e" stopOpacity="0.98" />
          </linearGradient>

          <linearGradient id="prism-right-shadow" x1="266" y1="22" x2="310" y2="198" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#7cf8d0" stopOpacity="0.32" />
            <stop offset="50%" stopColor="#081b16" stopOpacity="0.94" />
            <stop offset="100%" stopColor="#030908" stopOpacity="0.98" />
          </linearGradient>

          <linearGradient id="prism-edge-sheen" x1="115" y1="20" x2="295" y2="190" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#ffffff" stopOpacity="0.85" />
            <stop offset="45%" stopColor="#84fbe0" stopOpacity="0.55" />
            <stop offset="100%" stopColor="#19e6a2" stopOpacity="0.25" />
          </linearGradient>
        </defs>

        {/* Diagonal ambient crystalline planes */}
        <polygon points="30,220 190,40 245,40 110,220" fill="url(#prism-ray-1)" />
        <polygon points="150,220 330,10 360,35 215,220" fill="url(#prism-ray-1)" />

        {/* Left pillar of the faceted H */}
        <polygon
          points="116,44 142,32 142,196 116,208"
          fill="url(#prism-left-bevel)"
          stroke="url(#prism-edge-sheen)"
          strokeWidth="0.9"
        />
        <polygon
          points="142,32 174,40 174,186 142,196"
          fill="url(#prism-left-face)"
          stroke="rgba(132,251,224,0.32)"
          strokeWidth="0.8"
        />

        {/* Diagonal crystal crossbar */}
        <polygon
          points="164,116 244,76 244,112 164,152"
          fill="url(#prism-bridge)"
          stroke="rgba(220,255,244,0.5)"
          strokeWidth="0.9"
        />
        <polygon
          points="164,116 244,76 234,68 154,108"
          fill="rgba(210,255,242,0.28)"
        />

        {/* Right pillar of the faceted H */}
        <polygon
          points="236,24 270,12 270,188 236,202"
          fill="url(#prism-right-face)"
          stroke="url(#prism-edge-sheen)"
          strokeWidth="1"
        />
        <polygon
          points="270,12 298,24 298,196 270,188"
          fill="url(#prism-right-shadow)"
          stroke="rgba(132,251,224,0.24)"
          strokeWidth="0.8"
        />

        {/* Crisp specular edge highlights */}
        <line x1="142" y1="32" x2="142" y2="196" stroke="rgba(255,255,255,0.55)" strokeWidth="1.1" />
        <line x1="270" y1="12" x2="270" y2="188" stroke="rgba(255,255,255,0.65)" strokeWidth="1.2" />
        <line x1="164" y1="116" x2="244" y2="76" stroke="rgba(255,255,255,0.7)" strokeWidth="1" />
      </svg>
    </div>
  );
}
