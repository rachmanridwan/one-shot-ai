import type { CreateInviteResponse, UserListItem, UserRole } from "@cg/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Copy, Loader2, Plus } from "lucide-react";
import { useState } from "react";
import { PageHeader } from "@/components/app-shell";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/feedback";
import { Input } from "@/components/ui/field";
import { api, ApiError } from "@/lib/api";
import { usersQuery } from "@/lib/query";
import { formatUsd, relativeTime } from "@/lib/utils";

/** Owner only: who can sign in, what each may spend, and invite links. */
export function UsersPage() {
  const { data, isPending } = useQuery(usersQuery);
  const [error, setError] = useState<string | null>(null);

  return (
    <div className="space-y-4">
      <PageHeader
        title="Users"
        description="People who can sign in. Everyone spends this install's API keys, so each person has a monthly spend limit."
      />

      {error ? (
        <p className="rounded-lg border border-destructive/20 bg-destructive/8 px-3.5 py-3 text-sm text-destructive">
          {error}
        </p>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle>People</CardTitle>
          <CardDescription>
            Leave a limit empty to use the install default. Disabling someone signs them out
            at once and keeps their history.
          </CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          {isPending ? (
            <p className="p-4 text-muted-foreground">Loading…</p>
          ) : (
            data?.users.map((user) => (
              <PersonRow key={user.id} user={user} onError={setError} />
            ))
          )}
        </CardContent>
      </Card>

      <InviteCard
        invites={data?.invites ?? []}
        onError={setError}
      />
    </div>
  );
}

function PersonRow({
  user,
  onError,
}: {
  user: UserListItem;
  onError: (message: string | null) => void;
}) {
  const queryClient = useQueryClient();
  const [limit, setLimit] = useState(user.monthlyLimitUsd === null ? "" : String(user.monthlyLimitUsd));

  const update = useMutation({
    mutationFn: (patch: Parameters<typeof api.updateUser>[1]) => api.updateUser(user.id, patch),
    onMutate: () => onError(null),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["users"] }),
    onError: (cause) => onError(cause instanceof ApiError ? cause.message : "Could not save."),
  });

  const parsedLimit = limit.trim() === "" ? null : Number(limit);
  const limitValid = parsedLimit === null || (Number.isFinite(parsedLimit) && parsedLimit >= 0);
  const limitChanged = parsedLimit !== user.monthlyLimitUsd;

  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-border/60 px-4 py-3 last:border-b-0">
      <div className="min-w-0 flex-1 basis-56">
        <div className="flex flex-wrap items-center gap-1.5">
          <strong className="truncate font-semibold">{user.name}</strong>
          <Badge tone={user.role === "owner" ? "primary" : "default"}>{user.role}</Badge>
          {user.disabled ? <Badge tone="danger">disabled</Badge> : null}
        </div>
        <div className="truncate text-xs text-muted-foreground">
          {user.email} ·{" "}
          {user.lastLoginAt ? `last sign-in ${relativeTime(user.lastLoginAt)}` : "never signed in"}
        </div>
      </div>

      <div className="text-xs text-muted-foreground">
        spent this month{" "}
        <span className="font-mono text-foreground">{formatUsd(user.spentThisMonthUsd)}</span>
      </div>

      <div className="flex items-center gap-1.5">
        <Input
          type="number"
          min="0"
          step="1"
          value={limit}
          onChange={(event) => setLimit(event.target.value)}
          placeholder="default"
          aria-label={`Monthly limit for ${user.name} in USD`}
          className="h-7 w-24"
        />
        <Button
          size="sm"
          variant="outline"
          disabled={!limitValid || !limitChanged || update.isPending}
          onClick={() => update.mutate({ monthlyLimitUsd: parsedLimit })}
        >
          Save limit
        </Button>
      </div>

      <div className="flex items-center gap-1.5">
        <Button
          size="sm"
          variant="ghost"
          disabled={update.isPending}
          onClick={() => update.mutate({ role: user.role === "owner" ? "member" : "owner" })}
        >
          {user.role === "owner" ? "Make member" : "Make owner"}
        </Button>
        <Button
          size="sm"
          variant="ghost"
          disabled={update.isPending}
          onClick={() => update.mutate({ disabled: !user.disabled })}
        >
          {user.disabled ? "Enable" : "Disable"}
        </Button>
      </div>
    </div>
  );
}

function InviteCard({
  invites,
  onError,
}: {
  invites: Array<{ id: string; role: UserRole; createdAt: string; expiresAt: string }>;
  onError: (message: string | null) => void;
}) {
  const queryClient = useQueryClient();
  const [role, setRole] = useState<UserRole>("member");
  const [created, setCreated] = useState<CreateInviteResponse | null>(null);
  const [copied, setCopied] = useState(false);

  const create = useMutation({
    mutationFn: () => api.createInvite(role),
    onMutate: () => {
      onError(null);
      setCopied(false);
    },
    onSuccess: async (invite) => {
      setCreated(invite);
      await queryClient.invalidateQueries({ queryKey: ["users"] });
    },
    onError: (cause) => onError(cause instanceof ApiError ? cause.message : "Could not create the invite."),
  });

  const revoke = useMutation({
    mutationFn: (id: string) => api.revokeInvite(id),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["users"] }),
  });

  const link = created ? `${window.location.origin}${created.path}` : "";

  return (
    <Card>
      <CardHeader>
        <CardTitle>Invite someone</CardTitle>
        <CardDescription>
          Creates a one-time link, valid for 7 days. No email is sent: copy the link and send
          it yourself.
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={role}
            onChange={(event) => setRole(event.target.value as UserRole)}
            aria-label="Role for the invited person"
            className="h-8 rounded-md border border-input bg-card px-2 text-sm"
          >
            <option value="member">Member</option>
            <option value="owner">Owner</option>
          </select>
          <Button size="sm" onClick={() => create.mutate()} disabled={create.isPending}>
            {create.isPending ? <Loader2 className="animate-spin" /> : <Plus />}
            Create invite link
          </Button>
        </div>

        {created ? (
          <div className="grid gap-1.5 rounded-md border border-border/60 bg-muted p-3">
            <p className="text-xs text-muted-foreground">
              Shown once. Copy it now: only a hash is stored.
            </p>
            <div className="flex items-center gap-2">
              <Input readOnly value={link} className="h-8 font-mono text-xs" aria-label="Invite link" />
              <Button
                size="sm"
                variant="outline"
                onClick={async () => {
                  await navigator.clipboard.writeText(link);
                  setCopied(true);
                }}
              >
                {copied ? <Check /> : <Copy />}
                {copied ? "Copied" : "Copy"}
              </Button>
            </div>
          </div>
        ) : null}

        {invites.length > 0 ? (
          <div className="grid gap-1">
            <div className="eyebrow">Pending invites</div>
            {invites.map((invite) => (
              <div
                key={invite.id}
                className="flex items-center justify-between gap-3 border-b border-border/60 py-1.5 last:border-b-0"
              >
                <span className="text-xs text-secondary-foreground">
                  {invite.role} · created {relativeTime(invite.createdAt)} · expires{" "}
                  {new Date(invite.expiresAt).toLocaleDateString()}
                </span>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={revoke.isPending}
                  onClick={() => revoke.mutate(invite.id)}
                >
                  Revoke
                </Button>
              </div>
            ))}
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}
