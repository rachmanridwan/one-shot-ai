import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Clapperboard, Loader2 } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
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
    <div className="relative grid min-h-dvh place-items-center overflow-hidden px-6">
      <div className="pointer-events-none absolute inset-0 surface-grid opacity-[0.35]" />
      <div className="pointer-events-none absolute left-1/2 top-0 size-[640px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-primary/12 blur-3xl" />

      <div className="relative w-full max-w-sm">
        <div className="mb-8 flex flex-col items-center text-center">
          <div className="mb-4 grid size-12 place-items-center rounded-xl bg-primary text-primary-foreground">
            <Clapperboard className="size-6" strokeWidth={2.5} />
          </div>
          <h1 className="text-xl font-semibold tracking-tight">Content Generator</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            One project, one video, from topic to export.
          </p>
        </div>

        <Card>
          <CardContent className="pt-5">
            <form
              className="space-y-4"
              onSubmit={(event) => {
                event.preventDefault();
                setError(null);
                login.mutate(password);
              }}
            >
              <div className="space-y-2">
                <Label htmlFor="password">Password</Label>
                <Input
                  id="password"
                  type="password"
                  autoFocus
                  autoComplete="current-password"
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  placeholder="••••••••"
                />
              </div>

              {error ? (
                <p className="text-xs text-destructive">{error}</p>
              ) : null}

              <Button
                type="submit"
                className="w-full"
                disabled={login.isPending || password.length === 0}
              >
                {login.isPending ? <Loader2 className="animate-spin" /> : null}
                Sign in
              </Button>
            </form>
          </CardContent>
        </Card>

        <p className="mx-auto mt-6 max-w-[19rem] text-balance text-center text-[11px] leading-relaxed text-muted-foreground">
          Single-user install · password from <code>AUTH_PASSWORD</code> in your{" "}
          <code>.env</code>
        </p>
      </div>
    </div>
  );
}
