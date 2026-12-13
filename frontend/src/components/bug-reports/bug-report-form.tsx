"use client";

/**
 * The report form.
 *
 * A title, where the error occurred, and at least one image taken where it
 * happened — the images upload to the caller's pending slot first, and the
 * filing names their ids. The submit stays unavailable until all three are
 * present, and a server refusal keeps the filled-in fields instead of
 * discarding them.
 */

import { useTranslations } from "next-intl";
import { useState } from "react";
import { InlineAlert } from "@/components/shared/query-states";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useErrorText } from "@/lib/mes/i18n/error-text";
import { useFileBugReport } from "@/lib/mes/queries/bugReports";
import { BugReportImageField } from "./bug-report-image-field";

/** The three things a filing requires, and the unresolved-images guard. */
export function reportSubmittable(draft: {
  title: string;
  location: string;
  imageIds: string[];
  imagesUnresolved: boolean;
}): boolean {
  return (
    draft.title.trim() !== "" &&
    draft.location.trim() !== "" &&
    draft.imageIds.length > 0 &&
    !draft.imagesUnresolved
  );
}

export function BugReportForm({ onFiled }: { onFiled: () => void }) {
  const t = useTranslations("bugReports.form");
  const errorText = useErrorText();
  const fileReport = useFileBugReport();

  const [title, setTitle] = useState("");
  const [location, setLocation] = useState("");
  const [evidenceIds, setEvidenceIds] = useState<string[]>([]);
  const [imagesUnresolved, setImagesUnresolved] = useState(false);
  const [feedback, setFeedback] = useState<{
    tone: "error" | "success";
    message: string;
  } | null>(null);

  const titleMissing = title.trim() === "";
  const locationMissing = location.trim() === "";
  const imagesMissing = evidenceIds.length === 0;
  const incomplete = !reportSubmittable({
    title,
    location,
    imageIds: evidenceIds,
    imagesUnresolved,
  });

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (incomplete) return;
    setFeedback(null);
    try {
      await fileReport.run({
        input: {
          title: title.trim(),
          location: location.trim(),
          evidenceAttachmentIds: evidenceIds,
        },
      });
      // The parent owns the success confirmation and moves to My reports.
      setTitle("");
      setLocation("");
      setEvidenceIds([]);
      onFiled();
    } catch (cause) {
      setFeedback({ tone: "error", message: errorText(cause) });
    }
  };

  return (
    <form className="flex max-w-2xl flex-col gap-4" onSubmit={submit}>
      <div className="flex flex-col gap-1.5">
        <label htmlFor="bug-report-title" className="text-sm font-medium">
          {t("titleLabel")}
        </label>
        <Input
          id="bug-report-title"
          value={title}
          onChange={(event) => setTitle(event.target.value)}
          placeholder={t("titlePlaceholder")}
          aria-invalid={titleMissing || undefined}
        />
        {titleMissing ? (
          <p className="text-xs text-destructive">
            {t("required", { field: t("titleLabel") })}
          </p>
        ) : null}
      </div>

      <div className="flex flex-col gap-1.5">
        <label htmlFor="bug-report-location" className="text-sm font-medium">
          {t("locationLabel")}
        </label>
        <Textarea
          id="bug-report-location"
          value={location}
          onChange={(event) => setLocation(event.target.value)}
          placeholder={t("locationPlaceholder")}
          rows={2}
          aria-invalid={locationMissing || undefined}
        />
        {locationMissing ? (
          <p className="text-xs text-destructive">
            {t("required", { field: t("locationLabel") })}
          </p>
        ) : null}
      </div>

      <BugReportImageField
        attachmentIds={evidenceIds}
        onChange={setEvidenceIds}
        onUnresolvedChange={setImagesUnresolved}
        disabled={fileReport.loading}
      />
      {imagesMissing ? (
        <p className="text-xs text-destructive">{t("atLeastOneImage")}</p>
      ) : null}

      <div className="flex items-center gap-3">
        <Button type="submit" disabled={incomplete || fileReport.loading}>
          {fileReport.loading ? t("submitting") : t("submit")}
        </Button>
        {feedback ? (
          <InlineAlert tone={feedback.tone === "error" ? "error" : "success"}>
            {feedback.message}
          </InlineAlert>
        ) : null}
      </div>
    </form>
  );
}
