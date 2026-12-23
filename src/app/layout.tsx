import type { Metadata, Viewport } from "next";
import { DataProvider } from "@/lib/client/data";
import { THEME_SCRIPT } from "@/lib/client/theme";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "Pravah Onboard — AI-native 90-day onboarding", template: "%s · Pravah Onboard" },
  description: "Rules decide, agents propose, people approve. A 90-day onboarding journey for joiners, managers and HR.",
};

export const viewport: Viewport = { themeColor: "#0A0A0B", width: "device-width", initialScale: 1 };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" data-theme="dark" className="h-full antialiased" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
      </head>
      <body className="min-h-full text-fg">
        <DataProvider>{children}</DataProvider>
      </body>
    </html>
  );
}
