"use client";

/**
 * The resolve dialog.
 *
 * A fix record is a title, what was fixed, and at least one image taken after
 * the fix — the after-fix images upload to the reviewer's pending slot, and
 * the resolution names their ids. The submit stays unavailable until all
 * three are present, and a server refusal keeps the filled-in fields.
 */

import { useTranslations } from "next-intl";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useErrorText } from "@/lib/mes/i18n/error-text";
import {
  type BugReport,
  useResolveBugReport,
} from "@/lib/mes/queries/bugReports";
import { BugReportImageField } from "./bug-report-image-field";

/** The three things a fix record requires, and the unresolved-images guard. */
export function fixRecordSubmittable(draft: {
  fixedTitle: string;
  fixedContent: string;
  afterFixIds: string[];
  imagesUnresolved: boolean;
}): boolean {
  return (
    draft.fixedTitle.trim() !== "" &&
    draft.fixedContent.trim() !== "" &&
    draft.afterFixIds.length > 0 &&
    !draft.imagesUnresolved
  );
}

export function BugReportResolveDialog({
  report,
  onOpenChange,
  onResolved,
}: {
  report: BugReport;
  onOpenChange: (open: boolean) => void;
  onResolved: () => void;
}) {
  const t = useTranslations("bugReports.review");
  const errorText = useErrorText();
  const resolveReport = useResolveBugReport();

  const [fixedTitle, setFixedTitle] = useState("");
  const [fixedContent, setFixedContent] = useState("");
  const [afterFixIds, setAfterFixIds] = useState<string[]>([]);
  const [imagesUnresolved, setImagesUnresolved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const incomplete = !fixRecordSubmittable({
    fixedTitle,
    fixedContent,
    afterFixIds,
    imagesUnresolved,
  });

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (incomplete) return;
    setError(null);
    try {
      await resolveReport.run({
        id: report.id,
        input: {
          fixedTitle: fixedTitle.trim(),
          fixedContent: fixedContent.trim(),
          afterFixAttachmentIds: afterFixIds,
        },
      });
      onResolved();
    } catch (cause) {
      setError(errorText(cause));
    }
  };

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t("resolveTitle")}</DialogTitle>
          <DialogDescription>{report.title}</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="flex flex-col gap-3">
          <div className="grid gap-1">
            <label
              htmlFor="resolve-fixed-title"
              className="text-sm font-medium"
            >
              {t("fixedTitleLabel")}
            </label>
            <Input
              id="resolve-fixed-title"
              value={fixedTitle}
              onChange={(event) => setFixedTitle(event.target.value)}
              placeholder={t("fixedTitlePlaceholder")}
            />
          </div>
          <div className="grid gap-1">
            <label
              htmlFor="resolve-fixed-content"
              className="text-sm font-medium"
            >
              {t("fixedContentLabel")}
            </label>
            <Textarea
              id="resolve-fixed-content"
              value={fixedContent}
              onChange={(event) => setFixedContent(event.target.value)}
              placeholder={t("fixedContentPlaceholder")}
              rows={3}
            />
          </div>
          <BugReportImageField
            attachmentIds={afterFixIds}
            onChange={setAfterFixIds}
            onUnresolvedChange={setImagesUnresolved}
            disabled={resolveReport.loading}
          />
          {incomplete && afterFixIds.length === 0 ? (
            <p className="text-xs text-destructive">{t("atLeastOneImage")}</p>
          ) : null}
          {error ? (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          ) : null}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
            >
              {t("cancel")}
            </Button>
            <Button
              type="submit"
              disabled={incomplete || resolveReport.loading}
            >
              {resolveReport.loading ? t("resolving") : t("resolveConfirm")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
