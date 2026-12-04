import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/field";
import { api, ApiError } from "@/lib/api";

export function LoginPage() {
  const queryClient = useQueryClient();
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);

  const login = useMutation({
    mutationFn: (value: string) => api.login(value),
    onSuccess: async () => {
      await queryClient.invalidateQueries();
      window.location.replace("/");
    },
    onError: (cause) => {
      setError(
        cause instanceof ApiError && cause.status === 401
          ? "Wrong password."
          : "Could not sign in. Is the API running?",
      );
    },
  });

  return (
    <div className="grid min-h-dvh bg-card lg:grid-cols-2">
      <div className="flex min-w-0 flex-col px-10 py-7">
        <header className="flex items-center gap-2.5">
          <img src="/brand/jexa-horizontal-blue.png" alt="JEXA" className="h-6 w-auto" />
          <span className="border-l border-border pl-2.5 font-semibold text-primary">
            Content Generator
          </span>
        </header>

        <main className="grid flex-1 place-items-center py-9">
          <form
            className="grid w-full max-w-[360px] gap-4"
            onSubmit={(event) => {
              event.preventDefault();
              setError(null);
              login.mutate(password);
            }}
          >
            <div>
              <h1 className="text-[22px] font-semibold leading-tight tracking-[-0.01em]">
                Sign in
              </h1>
              <p className="mt-1 text-sm leading-normal text-muted-foreground">
                One project, one video, from topic to export.
              </p>
            </div>

            <div className="grid gap-1.5">
              <Label htmlFor="password">Password</Label>
              <Input
                id="password"
                type="password"
                autoFocus
                autoComplete="current-password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                placeholder="••••••••"
                className="h-9"
              />
            </div>

            {error ? (
              <p className="rounded-lg border border-destructive/20 bg-destructive/8 px-3.5 py-3 text-sm text-destructive">
                {error}
              </p>
            ) : null}

            <Button
              type="submit"
              size="lg"
              className="w-full"
              disabled={login.isPending || password.length === 0}
            >
              {login.isPending ? <Loader2 className="animate-spin" /> : null}
              Sign in
            </Button>

            <p className="text-xs leading-normal text-muted-foreground">
              Single-user install · password from{" "}
              <code className="font-mono text-[11.5px]">AUTH_PASSWORD</code> in your{" "}
              <code className="font-mono text-[11.5px]">.env</code>
            </p>
          </form>
        </main>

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
