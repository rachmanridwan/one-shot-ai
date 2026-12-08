import { MIN_PASSWORD_LENGTH } from "@cg/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { useState } from "react";
import { AuthError, AuthLayout } from "@/components/auth-layout";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/field";
import { api, ApiError } from "@/lib/api";

/** Public page behind an invite link: pick a name, email and password. */
export function InvitePage({ token }: { token: string }) {
  const queryClient = useQueryClient();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);

  const info = useQuery({
    queryKey: ["invite", token],
    queryFn: () => api.inviteInfo(token),
    retry: false,
  });

  const accept = useMutation({
    mutationFn: () => api.acceptInvite(token, { name: name.trim(), email: email.trim(), password }),
    onSuccess: async () => {
      await queryClient.invalidateQueries();
      window.location.replace("/");
    },
    onError: (cause) => {
      setError(cause instanceof ApiError ? cause.message : "Could not create the account.");
    },
  });

  const tooShort = password.length > 0 && password.length < MIN_PASSWORD_LENGTH;

  return (
    <AuthLayout>
      {info.isPending ? (
        <Loader2 className="size-5 animate-spin text-muted-foreground" />
      ) : !info.data?.valid ? (
        <div className="grid w-full max-w-[360px] gap-3">
          <h1 className="text-[22px] font-semibold leading-tight">This invite does not work</h1>
          <p className="text-sm leading-normal text-muted-foreground">
            The link has expired, was already used, or was withdrawn. Ask the owner for a new
            one.
          </p>
          <Button asChild variant="outline">
            <a href="/login">Back to sign in</a>
          </Button>
        </div>
      ) : (
        <form
          className="grid w-full max-w-[360px] gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            setError(null);
            accept.mutate();
          }}
        >
          <div>
            <h1 className="text-[22px] font-semibold leading-tight tracking-[-0.01em]">
              Create your account
            </h1>
            <p className="mt-1 text-sm leading-normal text-muted-foreground">
              You were invited as {info.data.role === "owner" ? "an owner" : "a member"}.
            </p>
          </div>

          <div className="grid gap-1.5">
            <Label htmlFor="name">Name</Label>
            <Input
              id="name"
              autoFocus
              autoComplete="name"
              value={name}
              onChange={(event) => setName(event.target.value)}
              className="h-9"
            />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="email">Email</Label>
            <Input
              id="email"
              type="email"
              autoComplete="username"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              className="h-9"
            />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="password">Password</Label>
            <Input
              id="password"
              type="password"
              autoComplete="new-password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              className="h-9"
            />
            <p className={tooShort ? "text-xs text-destructive" : "text-xs text-muted-foreground"}>
              At least {MIN_PASSWORD_LENGTH} characters.
            </p>
          </div>

          {error ? <AuthError>{error}</AuthError> : null}

          <Button
            type="submit"
            size="lg"
            className="w-full"
            disabled={
              accept.isPending ||
              name.trim().length === 0 ||
              email.trim().length === 0 ||
              password.length < MIN_PASSWORD_LENGTH
            }
          >
            {accept.isPending ? <Loader2 className="animate-spin" /> : null}
            Create account
          </Button>
        </form>
      )}
    </AuthLayout>
  );
}
