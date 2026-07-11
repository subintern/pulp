import Link from "next/link";

export function ToolShell({
  name,
  blurb,
  children,
}: {
  name: string;
  blurb: string;
  children: React.ReactNode;
}) {
  return (
    <main className="min-h-screen bg-background text-foreground">
      <div className="mx-auto max-w-3xl px-6 py-12">
        <p className="text-xs text-muted-foreground mb-8">
          <Link href="/" className="hover:text-accent transition-colors">
            pulp
          </Link>{" "}
          <span className="text-accent">/</span> {name}
        </p>
        <h1 className="font-display text-3xl font-medium tracking-tight mb-2">
          <span className="text-accent">■</span> {name}
        </h1>
        <p className="text-sm text-muted-foreground mb-10 max-w-xl">{blurb}</p>
        {children}
        <p className="mt-14 text-xs text-muted-foreground">
          runs locally in your browser · nothing uploads
        </p>
      </div>
    </main>
  );
}
