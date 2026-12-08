import type * as React from "react";

/**
 * The split layout shared by the sign-in and invite pages: the form on the left,
 * the dark brand panel on the right.
 */
export function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="grid min-h-dvh bg-card lg:grid-cols-2">
      <div className="flex min-w-0 flex-col px-10 py-7">
        <header className="flex items-center gap-2.5">
          <img src="/brand/jexa-horizontal-blue.png" alt="JEXA" className="h-6 w-auto" />
          <span className="border-l border-border pl-2.5 font-semibold text-primary">
            Content Generator
          </span>
        </header>

        <main className="grid flex-1 place-items-center py-9">{children}</main>

        <footer className="text-xs text-muted-foreground">
          © {new Date().getFullYear()} PT Jexa Progresi Teknologi
        </footer>
      </div>

      <aside className="relative isolate hidden items-end overflow-hidden bg-brand-deep p-12 text-white lg:flex">
        <img
          src="/brand/jexa-mark-white.png"
          alt=""
          className="absolute -right-[90px] -top-10 -z-10 h-[620px] max-w-none opacity-[0.07]"
        />
        <div className="max-w-[440px]">
          <p className="text-[clamp(21px,2.2vw,26px)] font-medium leading-[1.3] text-pretty">
            From a topic to a publish-ready video — script, voice, visuals, captions and
            export in one guided flow.
          </p>
          <span className="mt-3.5 block text-[#9fb3ca]">
            AI at every step, with your approval before anything is generated.
          </span>
        </div>
      </aside>
    </div>
  );
}

export function AuthError({ children }: { children: React.ReactNode }) {
  return (
    <p className="rounded-lg border border-destructive/20 bg-destructive/8 px-3.5 py-3 text-sm text-destructive">
      {children}
    </p>
  );
}
