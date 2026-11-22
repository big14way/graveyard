import type { Metadata, Viewport } from "next";
import { IBM_Plex_Mono, Pixelify_Sans } from "next/font/google";
import type { ReactNode } from "react";
import "./globals.css";

const pixel = Pixelify_Sans({ subsets: ["latin"], weight: ["400", "600", "700"], variable: "--font-pixel", display: "swap" });
const mono = IBM_Plex_Mono({ subsets: ["latin"], weight: ["400", "500", "600"], variable: "--font-mono", display: "swap" });

export const metadata: Metadata = {
  title: { default: "Graveyard: your repo, haunted by its own code", template: "%s · Graveyard" },
  description:
    "Paste a GitHub repository and walk through its graveyard: dead code, files only one person understands, files that keep breaking and abandoned branches, each with evidence.",
};

export const viewport: Viewport = { themeColor: "#0b0a1a", colorScheme: "dark" };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={`${pixel.variable} ${mono.variable}`}>
      <body>{children}</body>
    </html>
  );
}
