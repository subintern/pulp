import type { Metadata } from "next";
import { JetBrains_Mono } from "next/font/google";
import localFont from "next/font/local";
import "./globals.css";
import type { Viewport } from "next";
import { ThemeProvider } from "@/components/theme/ThemeProvider";
import { ThemePicker } from "@/components/theme/ThemePicker";
import { PWARegister } from "@/components/PWARegister";
import { PALETTE_INIT_SCRIPT } from "@/lib/themes";

const spaceGrotesk = localFont({
  src: "../public/fonts/SpaceGrotesk-Variable.woff2",
  display: "swap",
  variable: "--font-space",
  weight: "300 700",
});

const jetBrainsMono = JetBrains_Mono({
  subsets: ["latin"],
  display: "swap",
  variable: "--font-jb",
  weight: ["400", "500", "600", "700"],
});

const title = "pulp — PDF tools that never upload";
const description =
  "Merge, split, compress, encrypt, and scan PDFs entirely in your browser. No uploads, no accounts, no limits. A subintern product.";

export const metadata: Metadata = {
  metadataBase: new URL("https://pulp.subintern.com"),
  title,
  description,
  applicationName: "pulp",
  openGraph: { title, description, siteName: "pulp", type: "website" },
  appleWebApp: { capable: true, title: "pulp", statusBarStyle: "black-translucent" },
};

export const viewport: Viewport = {
  themeColor: "#1d6deb",
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html
      lang="en"
      className={`${spaceGrotesk.variable} ${jetBrainsMono.variable}`}
      suppressHydrationWarning
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: PALETTE_INIT_SCRIPT }} />
      </head>
      <body>
        <ThemeProvider attribute="class" defaultTheme="dark" enableSystem={false}>
          {children}
          <ThemePicker />
          <PWARegister />
        </ThemeProvider>
      </body>
    </html>
  );
}
