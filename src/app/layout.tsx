import type { Metadata, Viewport } from "next";
import "@fontsource-variable/fraunces";
import "@fontsource-variable/inter";
import "@fontsource-variable/caveat";
import "./globals.css";

export const metadata: Metadata = {
  title: "musicAlgo",
  description: "A personal music recommendation station",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#2f6fb6",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <div className="scene" aria-hidden="true" />
        {children}
      </body>
    </html>
  );
}
