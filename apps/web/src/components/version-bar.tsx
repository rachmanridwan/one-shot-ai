import type { ScriptVersion, Workspace } from "@cg/shared";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Copy, Pencil } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/field";
import { api } from "@/lib/api";
import { relativeTime } from "@/lib/utils";

/** What a version is called: its own name, or "Version 2". */
export function versionName(version: ScriptVersion): string {
  return version.label.trim() || `Version ${version.number}`;
}

/**
 * Which script version is being worked on, with the others kept beside it.
 *
 * Making a script or a clip plan again adds a version instead of replacing the old one, so the
 * pictures, voices and clips paid for under an earlier version are still there to go back to.
 * Switching changes what the whole project shows, prices and exports; nothing is generated or
 * charged by it.
 */
export function VersionBar({ projectId, workspace }: { projectId: string; workspace: Workspace }) {
  const queryClient = useQueryClient();
  const { versions } = workspace;
  const active = versions.find((version) => version.isActive);
  const [renaming, setRenaming] = useState(false);
  const [label, setLabel] = useState("");
  const [error, setError] = useState<string | null>(null);

  const refresh = (next: Workspace) => {
    setError(null);
    queryClient.setQueryData(["workspace", projectId], next);
    // What a click costs, what the preview shows and what counts as exported all depend on the version.
    for (const key of ["video-props", "quote", "cost-estimate", "renders", "projects"]) {
      void queryClient.invalidateQueries({ queryKey: key === "projects" ? [key] : [key, projectId] });
    }
  };
  const fail = (cause: unknown) => setError(cause instanceof Error ? cause.message : "That did not work.");

  const activate = useMutation({
    mutationFn: (versionId: string) => api.activateVersion(projectId, versionId),
    onSuccess: refresh,
    onError: fail,
  });
  const rename = useMutation({
    mutationFn: (name: string) => api.renameVersion(projectId, active?.id ?? "", name),
    onSuccess: (next) => {
      refresh(next);
      setRenaming(false);
    },
    onError: fail,
  });
  const duplicate = useMutation({
    mutationFn: () => api.duplicateVersion(projectId, active?.id ?? ""),
    onSuccess: refresh,
    onError: fail,
  });

  if (!active) return null;
  const busy = activate.isPending || rename.isPending || duplicate.isPending;

  return (
    <div className="mb-4 space-y-1.5 rounded-lg border border-border bg-card px-3 py-2.5">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <label htmlFor="script-version" className="text-xs font-medium text-muted-foreground">
          Script version
        </label>

        {renaming ? (
          <form
            className="flex items-center gap-1.5"
            onSubmit={(event) => {
              event.preventDefault();
              rename.mutate(label);
            }}
          >
            <Input
              autoFocus
              value={label}
              maxLength={80}
              placeholder={`Version ${active.number}`}
              aria-label="Version name"
              className="w-48"
              onChange={(event) => setLabel(event.target.value)}
            />
            <Button size="sm" type="submit" disabled={busy}>
              Save
            </Button>
            <Button size="sm" type="button" variant="ghost" disabled={busy} onClick={() => setRenaming(false)}>
              Cancel
            </Button>
          </form>
        ) : (
          <>
            <select
              id="script-version"
              value={active.id}
              disabled={busy || versions.length < 2}
              onChange={(event) => activate.mutate(event.target.value)}
              className="h-8 max-w-full rounded-md border border-input bg-card px-2 text-xs"
            >
              {versions.map((version) => (
                <option key={version.id} value={version.id}>
                  {versionName(version)} · {version.sceneCount} {version.sceneCount === 1 ? "scene" : "scenes"} ·{" "}
                  {relativeTime(version.createdAt)}
                </option>
              ))}
            </select>
            <Button
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => {
                setLabel(active.label);
                setRenaming(true);
              }}
            >
              <Pencil />
              Rename
            </Button>
            <Button size="sm" variant="outline" disabled={busy} onClick={() => duplicate.mutate()}>
              <Copy />
              Duplicate
            </Button>
          </>
        )}
      </div>
      <p className="text-[11px] text-muted-foreground">
        {versions.length < 2
          ? "Writing the script again adds a new version and keeps this one, with everything made for it."
          : "Switching only changes which version the project shows and exports. It makes and charges nothing."}
      </p>
      {error ? <p className="text-[11px] text-destructive">{error}</p> : null}
    </div>
  );
}
