import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { useState } from "react";
import { AuthError, AuthLayout } from "@/components/auth-layout";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/field";
import { api, ApiError } from "@/lib/api";

export function LoginPage() {
  const queryClient = useQueryClient();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);

  const login = useMutation({
    mutationFn: () => api.login(email.trim(), password),
    onSuccess: async () => {
      await queryClient.invalidateQueries();
      window.location.replace("/");
    },
    onError: (cause) => {
      setError(
        cause instanceof ApiError && cause.status === 401
          ? "Wrong email or password."
          : "Could not sign in. Is the API running?",
      );
    },
  });

  return (
    <AuthLayout>
      <form
        className="grid w-full max-w-[360px] gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          setError(null);
          login.mutate();
        }}
      >
        <div>
          <h1 className="text-[22px] font-semibold leading-tight tracking-[-0.01em]">Sign in</h1>
          <p className="mt-1 text-sm leading-normal text-muted-foreground">
            One project, one video, from topic to export.
          </p>
        </div>

        <div className="grid gap-1.5">
          <Label htmlFor="email">Email</Label>
          <Input
            id="email"
            type="email"
            autoFocus
            autoComplete="username"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            placeholder="you@example.com"
            className="h-9"
          />
        </div>

        <div className="grid gap-1.5">
          <Label htmlFor="password">Password</Label>
          <Input
            id="password"
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            placeholder="••••••••"
            className="h-9"
          />
        </div>

        {error ? <AuthError>{error}</AuthError> : null}

        <Button
          type="submit"
          size="lg"
          className="w-full"
          disabled={login.isPending || email.trim().length === 0 || password.length === 0}
        >
          {login.isPending ? <Loader2 className="animate-spin" /> : null}
          Sign in
        </Button>

        <p className="text-xs leading-normal text-muted-foreground">
          Need an account? Ask the owner of this install for an invite link.
        </p>
      </form>
    </AuthLayout>
  );
}
