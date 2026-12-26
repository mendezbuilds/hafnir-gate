import { continueRender, delayRender, staticFile } from "remotion";

const FONT_DEFS = [
  { family: "Space Grotesk", file: "space-grotesk-latin-400-normal.woff", weight: "400" },
  { family: "Space Grotesk", file: "space-grotesk-latin-500-normal.woff", weight: "500" },
  { family: "Space Grotesk", file: "space-grotesk-latin-600-normal.woff", weight: "600" },
  { family: "Space Grotesk", file: "space-grotesk-latin-700-normal.woff", weight: "700" },
  { family: "Inter", file: "inter-latin-300-normal.woff", weight: "300" },
  { family: "Inter", file: "inter-latin-400-normal.woff", weight: "400" },
  { family: "Inter", file: "inter-latin-500-normal.woff", weight: "500" },
  { family: "Inter", file: "inter-latin-600-normal.woff", weight: "600" },
  { family: "Geist Mono", file: "geist-mono-latin-400-normal.woff", weight: "400" },
  { family: "Geist Mono", file: "geist-mono-latin-500-normal.woff", weight: "500" },
];

let fontsPromise: Promise<void> | null = null;

export function ensureBrandFontsLoaded() {
  if (typeof window === "undefined") return;
  if (fontsPromise) return;
  const handle = delayRender("Loading HAFNIR Brand Kit V2 fonts");
  fontsPromise = Promise.all(
    FONT_DEFS.map(async (f) => {
      const ff = new FontFace(f.family, `url(${staticFile(`brand/fonts/${f.file}`)}) format("woff")`, {
        weight: f.weight,
        style: "normal",
        display: "block",
      });
      await ff.load();
      document.fonts.add(ff);
    })
  )
    .then(() => continueRender(handle))
    .catch((err) => {
      console.error("Font load error:", err);
      continueRender(handle);
    });
}
