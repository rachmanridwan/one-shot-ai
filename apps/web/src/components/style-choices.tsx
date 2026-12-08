import {
  STYLE_KIND_LABELS,
  contentTypePayloadSchema,
  type ContentTypePayload,
  type StyleKind,
  type StyleOption,
} from "@cg/shared";
import { Input, Label, Textarea, fieldClass } from "@/components/ui/field";
import { cn } from "@/lib/utils";

/** The five choices a project holds, plus the values for its content type's extra details. */
export interface StyleChoices {
  contentTypeId: string | null;
  visualStyleId: string | null;
  toneId: string | null;
  captionStyleId: string | null;
  musicMoodId: string | null;
  contentInputs: Record<string, string>;
}

export const NO_STYLE_CHOICES: StyleChoices = {
  contentTypeId: null,
  visualStyleId: null,
  toneId: null,
  captionStyleId: null,
  musicMoodId: null,
  contentInputs: {},
};

const FIELDS: ReadonlyArray<{ field: Exclude<keyof StyleChoices, "contentInputs">; kind: StyleKind }> = [
  { field: "contentTypeId", kind: "content_type" },
  { field: "visualStyleId", kind: "visual_style" },
  { field: "toneId", kind: "tone" },
  { field: "captionStyleId", kind: "caption_style" },
  { field: "musicMoodId", kind: "music_mood" },
];

function contentTypeOf(option: StyleOption | undefined): ContentTypePayload | null {
  if (!option) return null;
  const parsed = contentTypePayloadSchema.safeParse(option.payload);
  return parsed.success ? parsed.data : null;
}

/**
 * One picker per kind of style choice, each optional ("Default" means the plain
 * behaviour), and the extra details the chosen content type asks for.
 */
export function StyleChoicesForm({
  value,
  onChange,
  options,
  disabled = false,
}: {
  value: StyleChoices;
  onChange: (next: StyleChoices) => void;
  options: ReadonlyArray<StyleOption>;
  disabled?: boolean;
}) {
  function choose(field: Exclude<keyof StyleChoices, "contentInputs">, id: string | null) {
    const next = { ...value, [field]: id };
    if (field === "contentTypeId") {
      // Keep only the details the new content type still asks for.
      const keys = new Set(contentTypeOf(options.find((option) => option.id === id))?.inputs.map((input) => input.key));
      next.contentInputs = Object.fromEntries(
        Object.entries(value.contentInputs).filter(([key]) => keys.has(key)),
      );
    }
    onChange(next);
  }

  return (
    <div className="grid gap-3.5">
      {FIELDS.map(({ field, kind }) => {
        const list = options.filter((option) => option.kind === kind);
        const current = value[field];
        const chosen = list.find((option) => option.id === current);
        const missing = current !== null && !chosen;
        const label = STYLE_KIND_LABELS[kind];
        const contentType = kind === "content_type" ? contentTypeOf(chosen) : null;

        return (
          <div key={field} className="space-y-1.5">
            <Label htmlFor={`style-${field}`}>{label.singular}</Label>
            <select
              id={`style-${field}`}
              value={current ?? ""}
              disabled={disabled}
              onChange={(event) => choose(field, event.target.value || null)}
              className={cn(fieldClass, "h-8")}
            >
              <option value="">Default</option>
              {missing ? <option value={current ?? ""}>(no longer available)</option> : null}
              {list.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.name}
                </option>
              ))}
            </select>
            <p className="text-[11px] leading-normal text-muted-foreground">
              {chosen?.description || label.hint}
            </p>

            {contentType ? (
              <div className="grid gap-2.5 rounded-md border border-border/60 bg-muted px-3 py-2.5">
                <p className="text-[11px] leading-normal text-secondary-foreground">
                  {contentType.beats.map((beat) => `${beat.name} ${Math.round(beat.share)}%`).join("  →  ")}
                  {contentType.skipHook ? " · no separate hook step" : ""}
                </p>
                {contentType.inputs.map((input) => (
                  <div key={input.key} className="space-y-1">
                    <Label htmlFor={`detail-${input.key}`}>
                      {input.label}
                      {input.required ? <span className="text-destructive">*</span> : null}
                    </Label>
                    {input.kind === "longtext" ? (
                      <Textarea
                        id={`detail-${input.key}`}
                        value={value.contentInputs[input.key] ?? ""}
                        disabled={disabled}
                        onChange={(event) =>
                          onChange({ ...value, contentInputs: { ...value.contentInputs, [input.key]: event.target.value } })
                        }
                        className="min-h-16"
                      />
                    ) : (
                      <Input
                        id={`detail-${input.key}`}
                        type={input.kind === "number" ? "number" : "text"}
                        value={value.contentInputs[input.key] ?? ""}
                        disabled={disabled}
                        onChange={(event) =>
                          onChange({ ...value, contentInputs: { ...value.contentInputs, [input.key]: event.target.value } })
                        }
                      />
                    )}
                  </div>
                ))}
              </div>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}
