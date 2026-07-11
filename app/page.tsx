import Link from "next/link";
import { TOOLS } from "@/lib/tools";

export default function Home() {
  return (
    <main className="min-h-screen bg-background text-foreground">
      <div className="mx-auto max-w-4xl px-6 py-16">
        <header className="mb-14">
          <p className="text-xs text-muted-foreground mb-6">
            subintern <span className="text-accent">/</span> pulp
          </p>
          <h1 className="font-display text-4xl sm:text-5xl font-medium tracking-tight mb-4">
            paper, pulped<span className="text-accent animate-pulse">▋</span>
          </h1>
          <p className="text-sm text-muted-foreground leading-relaxed max-w-xl">
            pdf tools that run entirely in your browser. nothing uploads —
            verify it yourself in the network tab. no accounts, no limits,
            no watermarks. close the tab and nothing persists.
          </p>
        </header>

        <section>
          <h2 className="font-display text-lg mb-6">
            <span className="text-accent">■</span> tools
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-px bg-border border border-border">
            {TOOLS.map((t) => (
              <Link
                key={t.slug}
                href={`/${t.slug}`}
                className="group bg-card p-5 hover:bg-secondary transition-colors"
              >
                <div className="text-sm font-semibold mb-1">
                  <span className="text-muted-foreground group-hover:text-accent transition-colors">
                    ./
                  </span>
                  {t.name}
                </div>
                <div className="text-xs text-muted-foreground">{t.blurb}</div>
              </Link>
            ))}
          </div>
        </section>

        <footer className="mt-16 text-xs text-muted-foreground leading-relaxed">
          <p>
            built by an agent in one session as a capability demo — reverse-engineered
            from a shipped product&apos;s bundles, ported to the subintern stack.
            compression is real ghostscript compiled to webassembly, running locally.
          </p>
          <p className="mt-2">
            a <a href="https://subintern.com" className="text-accent hover:underline">subintern</a> product.
          </p>
        </footer>
      </div>
    </main>
  );
}
