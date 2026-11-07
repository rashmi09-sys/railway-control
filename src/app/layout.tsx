import "@fontsource-variable/inter";
import "./globals.css";
import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";

export const metadata: Metadata = {
  title: "Railway Control",
  description: "Start and stop a Railway container. Independent take-home, not an official Railway product.",
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  themeColor: "#13111c",
  colorScheme: "dark",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <a href="#main" className="skip">
          Skip to content
        </a>
        {children}
      </body>
    </html>
  );
}
