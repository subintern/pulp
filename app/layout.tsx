import type { Metadata } from "next";
import localFont from "next/font/local";
import "./globals.css";
import type { Viewport } from "next";
import { ThemeProvider } from "@/components/theme/ThemeProvider";
import BotEyes from "@/components/BotEyes";
import { Desk } from "@/components/Desk";
import { Shell } from "@/components/Shell";
import { PWARegister } from "@/components/PWARegister";
import { PALETTE_INIT_SCRIPT } from "@/lib/themes";

const spaceGrotesk = localFont({
  src: "../public/fonts/SpaceGrotesk-Variable.woff2",
  display: "swap",
  variable: "--font-space",
  weight: "300 700",
});

// opening a file needs it, and iPhones before iOS 17.4 and Chrome before 119 do not have it;
// scripts/copy-pdf-worker.mjs gives the pdf.js worker the same line
const WITH_RESOLVERS = "Promise.withResolvers??=function(){let a,b;const promise=new this((y,n)=>{a=y;b=n});return{promise,resolve:a,reject:b}};";

const title = "pulp: PDF tools that work in your browser";
const description =
  "Make a PDF smaller, join and split files, delete pages, add a password or convert to Word and JPG. Your files stay on your device. Free, no account.";

export const metadata: Metadata = {
  metadataBase: new URL("https://pulp.subintern.com"),
  title,
  description,
  applicationName: "pulp",
  openGraph: { title, description, siteName: "pulp", type: "website" },
  appleWebApp: { capable: true, title: "pulp", statusBarStyle: "black-translucent" },
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f8f7f2" },
    { media: "(prefers-color-scheme: dark)", color: "#161412" },
  ],
};

function Footer() {
  return (
    <footer className="mt-auto flex flex-wrap items-center justify-center gap-x-6 gap-y-1 px-4 pb-8 pt-10 text-[14px] text-muted-foreground">
      <span>
        Made by{" "}
        <a className="inline-flex min-h-11 items-center underline decoration-border underline-offset-4 hover:text-foreground" href="https://subintern.com">
          subintern
        </a>
      </span>
      <a className="inline-flex min-h-11 items-center underline decoration-border underline-offset-4 hover:text-foreground" href="https://crush.subintern.com">
        crush, for pictures
      </a>
      <a className="inline-flex min-h-11 items-center underline decoration-border underline-offset-4 hover:text-foreground" href="/licences">
        Licences
      </a>
    </footer>
  );
}

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html
      lang="en"
      className={spaceGrotesk.variable}
      suppressHydrationWarning
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: WITH_RESOLVERS + PALETTE_INIT_SCRIPT }} />
      </head>
      <body>
        <ThemeProvider attribute="class" defaultTheme="light" enableSystem={false}>
          <Desk>
            <Shell footer={<Footer />}>{children}</Shell>
          </Desk>
          <BotEyes />
          <PWARegister />
        </ThemeProvider>
      </body>
    </html>
  );
}
