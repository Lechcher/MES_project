"use client";

import { FileUp } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { graphqlRequest } from "@/lib/mes/client";
import {
  SHOPTIFY_PRODUCT_IMPORT_MUTATION,
  SHOPTIFY_PRODUCT_IMPORT_STATUS_QUERY,
} from "@/lib/mes/queries/shoptify";
import {
  IMPORT_MAX_BYTES,
  IMPORT_MAX_ROWS,
  type ImportInspection,
  importIsRunning,
  inspectImport,
} from "./products-view-model";
import { InlineError } from "./surface-kit";

interface ImportStatus {
  id: string;
  status: string;
  errorCode: string | null;
  objectCount: number;
  succeeded: number | null;
  failed: { line: number; message: string }[];
}

const POLL_MS = 2000;

/**
 * CSV import: validate against the caps before contacting the store, preview
 * the parsed rows, then follow the bulk operation until every row reports.
 */
export function ProductImportDialog({
  storeId,
  onOpenChange,
  onImported,
}: {
  storeId: string;
  onOpenChange: (open: boolean) => void;
  onImported: () => void;
}) {
  const t = useTranslations("shoptify.products.import");
  const [fileName, setFileName] = useState("");
  const [csv, setCsv] = useState("");
  const [inspection, setInspection] = useState<ImportInspection | null>(null);
  const [operationId, setOperationId] = useState("");
  const [status, setStatus] = useState<ImportStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const onImportedRef = useRef(onImported);
  onImportedRef.current = onImported;

  const running = operationId !== "" && importIsRunning(status?.status);
  const done = status !== null && !running;

  // The pagination and the status read share the same dependency: a new
  // operation starts a fresh poll, and a finished one stops it.
  useEffect(() => {
    if (operationId === "") return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const read = async () => {
      try {
        const data = await graphqlRequest<{
          shoptifyProductImportStatus: ImportStatus;
        }>(SHOPTIFY_PRODUCT_IMPORT_STATUS_QUERY, {
          variables: { storeId, operationId },
        });
        if (cancelled) return;
        setStatus(data.shoptifyProductImportStatus);
        if (importIsRunning(data.shoptifyProductImportStatus.status)) {
          timer = setTimeout(read, POLL_MS);
        } else {
          onImportedRef.current();
        }
      } catch (cause) {
        if (!cancelled) setError(cause);
      }
    };
    read();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [operationId, storeId]);

  async function pick(file: File | null) {
    setError(null);
    setStatus(null);
    setOperationId("");
    if (!file) {
      setFileName("");
      setCsv("");
      setInspection(null);
      return;
    }
    const text = await file.text();
    setFileName(file.name);
    setCsv(text);
    setInspection(inspectImport(text));
  }

  async function start() {
    if (!inspection?.ok) return;
    setBusy(true);
    setError(null);
    try {
      const data = await graphqlRequest<{
        shoptifyProductImport: { operationId: string; rows: number };
      }>(SHOPTIFY_PRODUCT_IMPORT_MUTATION, {
        variables: { input: { storeId, csv } },
      });
      setOperationId(data.shoptifyProductImport.operationId);
    } catch (cause) {
      setError(cause);
    } finally {
      setBusy(false);
    }
  }

  const problemMessage = inspection?.problem
    ? {
        empty: t("refused.empty"),
        missingTitle: t("refused.missingTitle"),
        tooManyRows: t("refused.tooManyRows", { rows: IMPORT_MAX_ROWS }),
        tooLarge: t("refused.tooLarge", { bytes: IMPORT_MAX_BYTES }),
      }[inspection.problem]
    : null;

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{t("title")}</DialogTitle>
          <DialogDescription>
            {t("description", {
              rows: IMPORT_MAX_ROWS,
              bytes: IMPORT_MAX_BYTES,
            })}
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-3">
          <div className="flex flex-col gap-1">
            <Label htmlFor="import-file">{t("file")}</Label>
            <input
              id="import-file"
              type="file"
              accept=".csv,text/csv"
              disabled={running}
              onChange={(event) => pick(event.target.files?.[0] ?? null)}
              className="text-sm"
            />
          </div>

          {inspection ? (
            <div className="flex flex-col gap-1 text-sm">
              <p className="font-medium">{fileName || t("noFile")}</p>
              <p className="text-muted-foreground">
                {t("summary", {
                  rows: inspection.dataRows,
                  bytes: inspection.bytes,
                })}
              </p>
              {problemMessage ? (
                <p role="alert" className="text-destructive">
                  {problemMessage}
                </p>
              ) : null}
            </div>
          ) : null}

          {inspection && inspection.preview.length > 0 ? (
            <div className="rounded-md border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t("line")}</TableHead>
                    {inspection.header.map((column, index) => (
                      // biome-ignore lint/suspicious/noArrayIndexKey: the preview is a static snapshot, so a column has no identity beyond its position
                      <TableHead key={`${column}-${index}`}>
                        {column || t("untitled")}
                      </TableHead>
                    ))}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {inspection.preview.slice(1).map((row, index) => (
                    // biome-ignore lint/suspicious/noArrayIndexKey: the preview is a static snapshot; rows have no id yet
                    <TableRow key={`row-${index}`}>
                      <TableCell className="text-muted-foreground">
                        {index + 2}
                      </TableCell>
                      {inspection.header.map((_, cell) => (
                        // biome-ignore lint/suspicious/noArrayIndexKey: the preview is a static snapshot, so a column has no identity beyond its position
                        <TableCell key={`cell-${cell}`}>
                          {row[cell] ?? ""}
                        </TableCell>
                      ))}
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          ) : null}

          {running ? (
            <p className="text-sm text-muted-foreground">
              {t("running", { objects: status?.objectCount ?? 0 })}
            </p>
          ) : null}

          {done && status ? (
            <div className="flex flex-col gap-2">
              <p className="text-sm">
                {t("result", {
                  succeeded: status.succeeded ?? 0,
                  failed: status.failed.length,
                })}
                {status.errorCode
                  ? ` ${t("errorCode", { code: status.errorCode })}`
                  : ""}
              </p>
              {status.failed.length > 0 ? (
                <div className="flex max-h-48 flex-col gap-1 overflow-y-auto rounded-md border p-2 text-sm">
                  {status.failed.map((row) => (
                    <p key={`${row.line}-${row.message}`}>
                      {t("failure", {
                        line: row.line,
                        message: row.message,
                      })}
                    </p>
                  ))}
                </div>
              ) : null}
            </div>
          ) : null}

          <InlineError error={error} />
        </div>

        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            {done ? t("close") : t("cancel")}
          </Button>
          <Button onClick={start} disabled={busy || running || !inspection?.ok}>
            <FileUp className="mr-2 size-4" aria-hidden />
            {running ? t("runningShort") : t("start")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
