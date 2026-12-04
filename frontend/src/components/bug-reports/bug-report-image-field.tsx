"use client";

/**
 * Evidence image input for a bug report.
 *
 * Unlike the ticket attachment field, a report's images have no record to
 * attach to yet: they are uploaded to the caller's own pending slot, and the
 * ids the route reports are what the filing or the resolution names — the
 * mutation adopts them onto the report. A file the route refused stays
 * retryable, and the caller can refuse a submission whose images have not
 * landed.
 */

import { Paperclip, RotateCcw, Trash2, Upload } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useId, useRef, useState } from "react";
import { InlineAlert } from "@/components/shared/query-states";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatBytes, useMesFormat } from "@/lib/mes/i18n/format";

/** The most evidence files one report (or resolution) may carry. */
const MAX_IMAGES = 5;

/** One record the files route reported after storing an image. */
interface StoredImage {
  id: string;
  url: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
}

interface PickedImage {
  key: string;
  file: File;
  status: "picked" | "uploading" | "stored" | "failed";
  /** The route's refusal message, when it refused the file. */
  failure?: string;
}

export function BugReportImageField({
  attachmentIds,
  onChange,
  onUnresolvedChange,
  disabled = false,
}: {
  attachmentIds: string[];
  onChange: (ids: string[]) => void;
  /**
   * Reports whether any picked image has not landed yet, so the caller can
   * refuse a submission whose evidence would otherwise be silently dropped.
   */
  onUnresolvedChange?: (unresolved: boolean) => void;
  disabled?: boolean;
}) {
  const t = useTranslations("bugReports.images");
  const fmt = useMesFormat();
  const inputId = useId();
  const [picked, setPicked] = useState<PickedImage[]>([]);
  const [error, setError] = useState<string | null>(null);

  const unresolved = picked.some(
    (entry) => entry.status === "picked" || entry.status === "uploading",
  );
  const unresolvedRef = useRef(unresolved);
  useEffect(() => {
    if (unresolvedRef.current === unresolved) return;
    unresolvedRef.current = unresolved;
    onUnresolvedChange?.(unresolved);
  }, [unresolved, onUnresolvedChange]);

  const upload = async () => {
    const queue = picked.filter((entry) => entry.status === "picked");
    if (queue.length === 0) return;

    setError(null);
    setPicked((current) =>
      current.map((entry) =>
        entry.status === "picked" ? { ...entry, status: "uploading" } : entry,
      ),
    );

    const form = new FormData();
    form.set("pending", "true");
    for (const entry of queue) form.append("files", entry.file);

    try {
      const response = await fetch("/api/mes/files", {
        method: "POST",
        body: form,
      });
      const body = (await response.json()) as {
        files?: StoredImage[];
        failures?: { fileName: string; message: string }[];
        error?: string;
      };
      if (!response.ok || !body.files) {
        setError(body.error ?? t("uploadFailed"));
        setPicked((current) =>
          current.map((entry) =>
            entry.status === "uploading"
              ? {
                  ...entry,
                  status: "failed",
                  failure: body.error ?? t("uploadFailed"),
                }
              : entry,
          ),
        );
        return;
      }

      const storedFiles = body.files ?? [];
      const stored = new Map(
        storedFiles.map((record) => [record.fileName, record]),
      );
      setPicked((current) =>
        current.map((entry) => {
          if (entry.status !== "uploading") return entry;
          const record = stored.get(entry.file.name);
          if (!record) {
            const failure = (body.failures ?? []).find(
              (item) => item.fileName === entry.file.name,
            );
            return {
              ...entry,
              status: "failed",
              failure: failure?.message ?? t("uploadFailed"),
            };
          }
          return { ...entry, status: "stored" };
        }),
      );
      // The ids come from the response, never from inside the state updater:
      // React runs updaters when it processes the update, so ids collected
      // there are still empty at this point and the caller would adopt none.
      const storedIds = storedFiles.map((record) => record.id);
      if (storedIds.length > 0) {
        onChange([...attachmentIds, ...storedIds]);
      }
    } catch {
      setError(t("uploadFailed"));
      setPicked((current) =>
        current.map((entry) =>
          entry.status === "uploading"
            ? { ...entry, status: "failed", failure: t("uploadFailed") }
            : entry,
        ),
      );
    }
  };

  return (
    <div className="flex flex-col gap-2">
      <Label htmlFor={inputId}>{t("label")}</Label>
      <Input
        id={inputId}
        type="file"
        accept="image/*,video/*"
        multiple
        className="max-w-sm"
        disabled={disabled || picked.length >= MAX_IMAGES}
        onChange={(event) => {
          const room = Math.max(0, MAX_IMAGES - picked.length);
          const files = Array.from(event.target.files ?? []).slice(0, room);
          if (files.length < (event.target.files?.length ?? 0)) {
            setError(t("tooMany", { limit: MAX_IMAGES }));
          }
          setPicked((current) => [
            ...current,
            ...files.map((file) => ({
              key: `${file.name}-${file.size}-${file.lastModified}-${current.length}`,
              file,
              status: "picked" as const,
            })),
          ]);
          event.target.value = "";
        }}
      />
      {picked.length > 0 ? (
        <ul className="flex flex-col gap-1 text-xs">
          {picked.map((entry) => (
            <li
              key={entry.key}
              className="flex min-w-0 items-center justify-between gap-2 border border-border px-2 py-1"
            >
              <span className="flex min-w-0 items-center gap-2">
                <Paperclip className="size-3 shrink-0" aria-hidden />
                <span className="truncate">{entry.file.name}</span>
                <span className="shrink-0 text-muted-foreground">
                  {formatBytes(
                    entry.file.size,
                    fmt.decimal(1).includes(",") ? "," : ".",
                  )}
                </span>
              </span>
              <span className="flex shrink-0 items-center gap-2">
                {entry.status === "uploading" ? (
                  <span className="text-muted-foreground">
                    {t("uploading")}
                  </span>
                ) : null}
                {entry.status === "stored" ? (
                  <span className="text-[#24a148]">{t("stored")}</span>
                ) : null}
                {entry.failure ? (
                  <span className="text-destructive">{entry.failure}</span>
                ) : null}
                {entry.status === "picked" ? (
                  <Button
                    size="xs"
                    variant="outline"
                    onClick={() =>
                      setPicked((current) =>
                        current.filter((item) => item.key !== entry.key),
                      )
                    }
                  >
                    <Trash2 aria-hidden />
                    {t("remove")}
                  </Button>
                ) : null}
                {entry.status === "failed" ? (
                  <Button
                    size="xs"
                    variant="outline"
                    disabled={disabled}
                    onClick={() =>
                      setPicked((current) =>
                        current.map((item) =>
                          item.key === entry.key
                            ? { ...item, status: "picked", failure: undefined }
                            : item,
                        ),
                      )
                    }
                  >
                    <RotateCcw aria-hidden />
                    {t("retry")}
                  </Button>
                ) : null}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
      <div className="flex items-center gap-2">
        <Button
          size="sm"
          variant="outline"
          disabled={
            disabled || !picked.some((entry) => entry.status === "picked")
          }
          onClick={upload}
        >
          <Upload aria-hidden />
          {picked.some((entry) => entry.status === "uploading")
            ? t("uploading")
            : t("upload")}
        </Button>
        {attachmentIds.length > 0 ? (
          <span className="text-xs text-muted-foreground">
            {t("attached", { count: attachmentIds.length })}
          </span>
        ) : null}
      </div>
      {error ? <InlineAlert tone="error">{error}</InlineAlert> : null}
    </div>
  );
}
