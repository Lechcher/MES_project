"use client";

import { useTranslations } from "next-intl";
import { useMemo, useState } from "react";
import {
  canDecideTicket,
  partitionViolationTickets,
  type ViolationEmployeeOption,
  type ViolationSection,
  violationDraftSubmittable,
  violationEmployeeOptions,
} from "@/components/performance/violation-view";
import { AttachmentList } from "@/components/shared/attachment-preview";
import { useServerExport } from "@/components/shared/export-action";
import { InlineAlert, LoadingState } from "@/components/shared/query-states";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Combobox,
  ComboboxChip,
  ComboboxChips,
  ComboboxChipsInput,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxItem,
  ComboboxList,
  ComboboxValue,
  useComboboxAnchor,
} from "@/components/ui/combobox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useErrorText } from "@/lib/mes/i18n/error-text";
import { useMesFormat } from "@/lib/mes/i18n/format";
import { useDomainLabels } from "@/lib/mes/i18n/labels";
import { canFileViolation } from "@/lib/mes/queries/access";
import {
  CONFIRM_VIOLATION_TICKET_MUTATION,
  CREATE_VIOLATION_TICKET_MUTATION,
  KPI_AUDIT_QUERY,
  PRINT_VIOLATION_TICKET_MUTATION,
  REJECT_VIOLATION_TICKET_MUTATION,
  SUBMIT_VIOLATION_TICKET_MUTATION,
  VIOLATION_TICKETS_QUERY,
} from "@/lib/mes/queries/performance";
import type { RoleCode, ViolationTicket } from "@/lib/mes/queries/types";
import { useApiQuery } from "@/lib/mes/queries/use-api";
import { useMutation, useRoleCode } from "@/lib/mes/session";

/**
 * The current month, the period the form's employee options are read for.
 *
 * The read is the Level-3 audit operation, which every filing role may call and
 * which the server already scopes — a Department Head's options are their own
 * department, HR and Super Admin read company-wide — so the form offers
 * exactly the employees the caller may penalize.
 */
function currentMonth(): { periodYear: number; periodMonth: number } {
  const now = new Date();
  return {
    periodYear: now.getFullYear(),
    periodMonth: now.getMonth() + 1,
  };
}

/**
 * Violation tickets, in three parts: create the penalty document and submit
 * the penalty request, review the requests that arrive, and read the penalty
 * history.
 *
 * The API decides which tickets come back and which writes are allowed; this
 * surface hides what the caller's role may not do rather than disabling it.
 */
export function ViolationTicketsSection() {
  const t = useTranslations("performance.violation");
  const errorText = useErrorText();
  const role = useRoleCode() as RoleCode | null;
  const mayFile = canFileViolation(role);

  const employeeAnchor = useComboboxAnchor();

  const ticketsQuery = useApiQuery<{
    violationTickets: ViolationTicket[];
  }>(VIOLATION_TICKETS_QUERY);

  const employeeOptionsQuery = useApiQuery<{
    kpiAuditLevel3Employee: {
      nodes: { user: ViolationEmployeeOption }[];
    };
  }>(mayFile ? KPI_AUDIT_QUERY("level3") : null, {
    filter: { months: [currentMonth()] },
    offset: 0,
    limit: 100,
  });

  const create = useMutation<{ createViolationTicket: { id: string } }>(
    CREATE_VIOLATION_TICKET_MUTATION,
  );
  const submit = useMutation(SUBMIT_VIOLATION_TICKET_MUTATION);
  const confirm = useMutation(CONFIRM_VIOLATION_TICKET_MUTATION);
  const reject = useMutation(REJECT_VIOLATION_TICKET_MUTATION);
  const printTicket = useServerExport(
    PRINT_VIOLATION_TICKET_MUTATION,
    "printViolationTicket",
  );

  const [section, setSection] = useState<ViolationSection>("create");
  const [userId, setUserId] = useState("");
  const [feedback, setFeedback] = useState<{
    tone: "error" | "success";
    message: string;
  } | null>(null);
  const [rejectReason, setRejectReason] = useState<Record<string, string>>({});
  const [pickedFile, setPickedFile] = useState<Record<string, File | null>>({});
  const [uploadingId, setUploadingId] = useState<string | null>(null);

  const employeeOptions = useMemo(
    () =>
      violationEmployeeOptions(
        employeeOptionsQuery.data?.kpiAuditLevel3Employee.nodes ?? [],
      ),
    [employeeOptionsQuery.data],
  );
  // The combobox's value is the picked employee itself, so the selected row
  // stays visible while its name or code is still the typed query.
  const selectedEmployee =
    employeeOptions.find((employee) => employee.id === userId) ?? null;

  const tickets = ticketsQuery.data?.violationTickets ?? [];
  const sections = useMemo(() => partitionViolationTickets(tickets), [tickets]);

  const reload = () => ticketsQuery.refetch();

  const fileDraft = async (event: React.FormEvent) => {
    event.preventDefault();
    setFeedback(null);
    try {
      await create.run({ input: { userId } });
      setFeedback({ tone: "success", message: t("drafted") });
      setUserId("");
      reload();
    } catch (cause) {
      setFeedback({ tone: "error", message: errorText(cause) });
    }
  };

  const submitRequest = async (ticket: ViolationTicket) => {
    setFeedback(null);
    try {
      await submit.run({ id: ticket.id });
      setFeedback({
        tone: "success",
        message: t("submitted", { code: ticket.code }),
      });
      reload();
    } catch (cause) {
      setFeedback({ tone: "error", message: errorText(cause) });
    }
  };

  const decide = async (
    ticket: ViolationTicket,
    decision: "confirm" | "reject",
  ) => {
    setFeedback(null);
    try {
      if (decision === "confirm") {
        await confirm.run({ id: ticket.id });
        setFeedback({
          tone: "success",
          message: t("confirmed", { code: ticket.code }),
        });
      } else {
        await reject.run({
          id: ticket.id,
          reason: (rejectReason[ticket.id] ?? "").trim(),
        });
        setFeedback({
          tone: "success",
          message: t("rejected", { code: ticket.code }),
        });
        setRejectReason((current) => ({ ...current, [ticket.id]: "" }));
      }
      reload();
    } catch (cause) {
      setFeedback({ tone: "error", message: errorText(cause) });
    }
  };

  /**
   * Upload the signed penalty document.
   *
   * The document attaches to the draft through the files route with the
   * violation owner, and the submission of its request opens as soon as it
   * lands.
   */
  const uploadSigned = async (ticket: ViolationTicket) => {
    const file = pickedFile[ticket.id];
    if (!file) return;
    setFeedback(null);
    setUploadingId(ticket.id);
    try {
      const form = new FormData();
      form.set("violationTicketId", ticket.id);
      form.append("files", file);
      const response = await fetch("/api/mes/files", {
        method: "POST",
        body: form,
      });
      const body = (await response.json()) as {
        files?: unknown[];
        error?: string;
      };
      if (!response.ok || !body.files || body.files.length === 0) {
        setFeedback({
          tone: "error",
          message: body.error ?? errorText(new Error(t("uploadFailed"))),
        });
        return;
      }
      setPickedFile((current) => ({ ...current, [ticket.id]: null }));
      setFeedback({ tone: "success", message: t("uploaded") });
      reload();
    } catch (cause) {
      setFeedback({ tone: "error", message: errorText(cause) });
    } finally {
      setUploadingId(null);
    }
  };

  const formIncomplete = !userId;

  const loading = ticketsQuery.loading && tickets.length === 0;

  return (
    <section className="flex flex-col gap-4">
      <div>
        <h3 className="text-sm font-semibold">{t("title")}</h3>
        <p className="text-xs text-muted-foreground">{t("description")}</p>
      </div>

      {feedback ? (
        <InlineAlert tone={feedback.tone}>{feedback.message}</InlineAlert>
      ) : null}
      {ticketsQuery.error ? (
        <InlineAlert tone="error">{errorText(ticketsQuery.error)}</InlineAlert>
      ) : null}
      {printTicket.error ? (
        <InlineAlert tone="error">{errorText(printTicket.error)}</InlineAlert>
      ) : null}

      {loading ? <LoadingState label={t("loading")} rows={2} /> : null}

      <Tabs
        value={section}
        onValueChange={(value) => setSection(value as ViolationSection)}
      >
        <TabsList variant="line">
          <TabsTrigger value="create">{t("sectionCreate")}</TabsTrigger>
          <TabsTrigger value="review">{t("sectionReview")}</TabsTrigger>
          <TabsTrigger value="history">{t("sectionHistory")}</TabsTrigger>
        </TabsList>

        <TabsContent value="create" className="mt-4">
          <div className="flex flex-col gap-4">
            {mayFile ? (
              <form
                onSubmit={fileDraft}
                className="flex flex-wrap items-end gap-3 border border-border p-4"
              >
                <div className="grid gap-1">
                  <Label htmlFor="violation-user">{t("employeeLabel")}</Label>
                  {/* The label carries the name and the employee code, so one
                      typed query searches by either. */}
                  <Combobox
                    items={employeeOptions}
                    value={selectedEmployee}
                    onValueChange={(next) => setUserId(next?.id ?? "")}
                    itemToStringLabel={(employee) =>
                      `${employee.fullName} (${employee.userCode})`
                    }
                    itemToStringValue={(employee) => employee.id}
                    isItemEqualToValue={(a, b) => a.id === b.id}
                  >
                    <ComboboxChips ref={employeeAnchor} className="w-full">
                      <ComboboxValue>
                        {(value) => (
                          <>
                            {value ? (
                              <ComboboxChip key={value.id}>
                                {value.fullName} ({value.userCode})
                              </ComboboxChip>
                            ) : null}
                            <ComboboxChipsInput
                              id="violation-user"
                              placeholder={t("selectEmployee")}
                            />
                          </>
                        )}
                      </ComboboxValue>
                    </ComboboxChips>
                    <ComboboxContent anchor={employeeAnchor}>
                      <ComboboxEmpty>{t("employeeEmpty")}</ComboboxEmpty>
                      <ComboboxList>
                        {(employee: ViolationEmployeeOption) => (
                          <ComboboxItem key={employee.id} value={employee}>
                            {employee.fullName} ({employee.userCode})
                          </ComboboxItem>
                        )}
                      </ComboboxList>
                    </ComboboxContent>
                  </Combobox>
                </div>
                <Button
                  type="submit"
                  disabled={create.loading || formIncomplete}
                >
                  {create.loading ? t("submitting") : t("file")}
                </Button>
              </form>
            ) : null}

            <TicketList
              tickets={sections.drafts}
              emptyLabel={t("draftsEmpty")}
              renderActions={(ticket) => (
                <>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => printTicket.execute({ id: ticket.id })}
                  >
                    {t("downloadDocument")}
                  </Button>
                  <span className="flex items-center gap-2">
                    <Input
                      type="file"
                      accept="image/*"
                      aria-label={t("documentImageLabel")}
                      className="max-w-56"
                      onChange={(event) =>
                        setPickedFile((current) => ({
                          ...current,
                          [ticket.id]: event.target.files?.[0] ?? null,
                        }))
                      }
                    />
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={
                        uploadingId === ticket.id || !pickedFile[ticket.id]
                      }
                      onClick={() => uploadSigned(ticket)}
                    >
                      {uploadingId === ticket.id ? t("uploading") : t("upload")}
                    </Button>
                  </span>
                  {violationDraftSubmittable(ticket) ? (
                    <Button
                      size="sm"
                      disabled={submit.loading}
                      onClick={() => submitRequest(ticket)}
                    >
                      {t("submitRequest")}
                    </Button>
                  ) : (
                    <span className="text-xs text-muted-foreground">
                      {t("submitNeedsDocument")}
                    </span>
                  )}
                </>
              )}
            />
          </div>
        </TabsContent>

        <TabsContent value="review" className="mt-4">
          <TicketList
            tickets={sections.pending}
            emptyLabel={t("pendingEmpty")}
            renderActions={(ticket) => (
              <>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => printTicket.execute({ id: ticket.id })}
                >
                  {t("downloadDocument")}
                </Button>
                {canDecideTicket(role, ticket) ? (
                  <span className="flex flex-wrap items-end gap-2">
                    <Input
                      aria-label={t("rejectReasonLabel")}
                      className="max-w-72"
                      value={rejectReason[ticket.id] ?? ""}
                      onChange={(event) =>
                        setRejectReason((current) => ({
                          ...current,
                          [ticket.id]: event.target.value,
                        }))
                      }
                    />
                    <Button
                      size="sm"
                      disabled={confirm.loading}
                      onClick={() => decide(ticket, "confirm")}
                    >
                      {t("approve")}
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={
                        reject.loading ||
                        !(rejectReason[ticket.id] ?? "").trim()
                      }
                      onClick={() => decide(ticket, "reject")}
                    >
                      {t("reject")}
                    </Button>
                  </span>
                ) : null}
              </>
            )}
          />
        </TabsContent>

        <TabsContent value="history" className="mt-4">
          <TicketList
            tickets={sections.history}
            emptyLabel={t("historyEmpty")}
            renderActions={(ticket) => (
              <Button
                size="sm"
                variant="outline"
                onClick={() => printTicket.execute({ id: ticket.id })}
              >
                {t("downloadDocument")}
              </Button>
            )}
          />
        </TabsContent>
      </Tabs>
    </section>
  );
}

/** One section's tickets, each with the actions that section offers. */
function TicketList({
  tickets,
  emptyLabel,
  renderActions,
}: {
  tickets: ViolationTicket[];
  emptyLabel: string;
  renderActions: (ticket: ViolationTicket) => React.ReactNode;
}) {
  const t = useTranslations("performance.violation");
  const labels = useDomainLabels();
  const fmt = useMesFormat();

  if (tickets.length === 0) {
    return <p className="text-xs text-muted-foreground">{emptyLabel}</p>;
  }

  return (
    <ul className="flex flex-col gap-3">
      {tickets.map((ticket) => (
        <li
          key={ticket.id}
          className="flex flex-col gap-2 border border-border p-4"
        >
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-semibold">{ticket.code}</span>
            <Badge variant="outline">{labels.ticketState(ticket.state)}</Badge>
            <span className="text-xs text-muted-foreground">
              {t("issuedAt", { date: fmt.dateTime(ticket.createdAt) })}
            </span>
          </div>
          <p className="text-xs text-muted-foreground">
            {t("employee", {
              name: ticket.user.fullName,
              code: ticket.user.userCode,
            })}
          </p>
          <dl className="grid gap-1 text-xs">
            {ticket.decisionReason ? (
              <div>
                <dt className="inline font-medium">{t("decisionLabel")}: </dt>
                <dd className="inline">{ticket.decisionReason}</dd>
              </div>
            ) : null}
          </dl>
          {ticket.attachments.length > 0 ? (
            <AttachmentList attachments={ticket.attachments} />
          ) : (
            <p className="text-xs text-muted-foreground">
              {t("documentMissing")}
            </p>
          )}
          <div className="flex flex-wrap items-center gap-2">
            {renderActions(ticket)}
          </div>
        </li>
      ))}
    </ul>
  );
}
