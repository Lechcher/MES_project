"use client";

import { KanbanSquare, List as ListIcon, Plus } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  DEFAULT_DONE_WINDOW,
  type DoneWindowValue,
  doneWindowStart,
  LANES,
  type LaneId,
} from "@/components/jobs/board-model";
import { JobsBoard } from "@/components/jobs/jobs-board";
import { TaskPreviewDialog } from "@/components/jobs/task-preview-dialog";
import { AppPageHeader } from "@/components/shared/app-page-header";
import { ExportButton } from "@/components/shared/export-action";
import { PaginationBar } from "@/components/shared/pagination-bar";
import {
  EmptyState,
  ErrorState,
  LoadingState,
} from "@/components/shared/query-states";
import { SecondaryBadge } from "@/components/shared/secondary-badge";
import { StateBadge } from "@/components/shared/state-badge";
import { useDebouncedValue } from "@/components/shared/use-debounced-value";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useMesFormat } from "@/lib/mes/i18n/format";
import { useDomainLabels } from "@/lib/mes/i18n/labels";
import { canCreateTicket } from "@/lib/mes/queries/access";
import { DEPARTMENTS_QUERY } from "@/lib/mes/queries/common";
import {
  APP_LANE_TOTAL_QUERY,
  EXPORT_TASKS_MUTATION,
  PROJECTS_QUERY,
  TASKS_BOARD_QUERY,
  TASKS_QUERY,
} from "@/lib/mes/queries/jobs";
import { TICKET_STATE_CODES } from "@/lib/mes/queries/registries";
import type {
  Connection,
  DepartmentDetail,
  Priority,
  ProjectRef,
  RoleCode,
  TaskFilter,
  TaskSummary,
  TaskType,
  TicketStateCode,
} from "@/lib/mes/queries/types";
import { useApiQuery } from "@/lib/mes/queries/use-api";
import { useRoleCode, useViewer } from "@/lib/mes/session";
import { useBoardSelection } from "./board-selection";

const PAGE_LIMIT = 20;
const LANE_LIMIT = 100;
const DONE_LIMIT = 50;
const LAYOUT_STORAGE_KEY = "mes.jobs.layout";

/** The two Board|List layouts, persisted per browser. */
type JobsLayout = "board" | "list";

const DAYS = [
  { key: "yesterday", offset: -1 },
  { key: "today", offset: 0 },
  { key: "tomorrow", offset: 1 },
] as const;

type DayKey = (typeof DAYS)[number]["key"] | "all";

type PriorityValue = Priority | "ALL";
type TypeValue = TaskType | "ALL";
type StateValue = TicketStateCode | "ALL";

function dayRange(day: DayKey): {
  endDateAfter?: string;
  endDateBefore?: string;
} {
  if (day === "all") return {};
  const offset = DAYS.find((entry) => entry.key === day)?.offset ?? 0;
  const target = new Date();
  target.setUTCHours(0, 0, 0, 0);
  target.setUTCDate(target.getUTCDate() + offset);
  const after = target.toISOString();
  const before = new Date(target.getTime() + 86_400_000).toISOString();
  return { endDateAfter: after, endDateBefore: before };
}

/**
 * Jobs: the kanban board as the default layout beside the classic list. Both
 * share the header's filters, the 1-click day context and exports. The board is
 * role-scoped by the server like the list; a wide viewport shows the inspector
 * beside the lanes, a narrow one routes to the detail page.
 */
export function JobsView() {
  const viewer = useViewer();
  const role = useRoleCode() as RoleCode | null;
  const t = useTranslations("jobs.list");
  const tBoard = useTranslations("jobs.board");
  const labels = useDomainLabels();
  const fmt = useMesFormat();

  const [day, setDay] = useState<DayKey>("today");
  const [state, setState] = useState<StateValue>("ALL");
  const [priority, setPriority] = useState<PriorityValue>("ALL");
  const [taskType, setTaskType] = useState<TypeValue>("ALL");
  const [overdue, setOverdue] = useState(false);
  const [urgent, setUrgent] = useState(false);
  const [projectId, setProjectId] = useState("ALL");
  const [departmentId, setDepartmentId] = useState("ALL");
  const [searchInput, setSearchInput] = useState("");
  const [offset, setOffset] = useState(0);
  const [doneWindow, setDoneWindow] =
    useState<DoneWindowValue>(DEFAULT_DONE_WINDOW);
  const [layout, setLayout] = usePersistentLayout();

  const { selectedTaskId, selectTask, clearSelection } = useBoardSelection();

  const search = useDebouncedValue(searchInput, 300);
  const canFilterOrg = role !== null && role !== "EMPLOYEE";

  const departmentsQuery = useApiQuery<{
    departments: DepartmentDetail[];
  }>(DEPARTMENTS_QUERY, {}, { enabled: canFilterOrg, liveArea: "users" });
  const projectsQuery = useApiQuery<{ projects: Connection<ProjectRef> }>(
    PROJECTS_QUERY,
    { filter: { isActive: true } },
    { enabled: canFilterOrg },
  );

  /** The shared filter body both layouts append their state selection to. */
  const filterBase = useMemo<TaskFilter>(() => {
    const base: TaskFilter = {
      ...dayRange(day),
      priority: priority === "ALL" ? undefined : priority,
      taskType: taskType === "ALL" ? undefined : taskType,
      isOverdue: overdue ? true : undefined,
      isUrgentHourly: urgent ? true : undefined,
      projectId: projectId === "ALL" ? undefined : projectId,
      departmentId: departmentId === "ALL" ? undefined : departmentId,
      search: search.trim() ? search.trim() : undefined,
    };
    if (state !== "ALL") {
      // The single-state filter stays a full constraint in both layouts: on
      // the board it narrows a lane to emptiness while the others stay.
      base.state = state;
    }
    return base;
  }, [
    day,
    state,
    priority,
    taskType,
    overdue,
    urgent,
    projectId,
    departmentId,
    search,
  ]);

  const filter = useMemo<TaskFilter>(() => filterBase, [filterBase]);

  const board = useBoardLanes({ filterBase, doneWindow });
  const isBoard = layout === "board";
  const wide = useWideViewport();

  const { data, loading, error, refetch } = useApiQuery<{
    tasks: Connection<TaskSummary>;
  }>(
    TASKS_QUERY,
    {
      filter,
      orderBy: "CREATED_AT_DESC",
      offset,
      limit: PAGE_LIMIT,
    },
    { liveArea: "tickets" },
  );

  const tasks = data?.tasks;
  const resetPage = () => setOffset(0);

  const onSelectCard = useCallback(
    (task: TaskSummary) => {
      if (wide) selectTask(task.id);
      else window.location.assign(`/jobs/tasks/${task.id}`);
    },
    [selectTask, wide],
  );

  const onOpenIntent = useCallback(
    (taskId: string) => {
      if (wide) selectTask(taskId);
      else window.location.assign(`/jobs/tasks/${taskId}`);
    },
    [selectTask, wide],
  );

  if (!viewer) return null;

  const boardBusy = board.loading && board.tasks.length === 0;
  const boardEmpty = !boardBusy && !board.error && board.tasks.length === 0;

  return (
    <div>
      <AppPageHeader
        eyebrow={labels.module("jobs")}
        title={t("title")}
        description={t("roleScoped", {
          role: role ? labels.role(role) : "—",
        })}
        actions={
          <>
            <fieldset className="flex">
              <legend className="sr-only">{tBoard("layout")}</legend>
              <Button
                size="sm"
                variant={isBoard ? "default" : "outline"}
                aria-pressed={isBoard}
                onClick={() => setLayout("board")}
              >
                <KanbanSquare data-icon="inline-start" />
                {tBoard("layoutBoard")}
              </Button>
              <Button
                size="sm"
                variant={isBoard ? "outline" : "default"}
                aria-pressed={!isBoard}
                onClick={() => setLayout("list")}
              >
                <ListIcon data-icon="inline-start" />
                {tBoard("layoutList")}
              </Button>
            </fieldset>
            <ExportButton
              mutation={EXPORT_TASKS_MUTATION}
              resultKey="exportTasks"
              label={t("exportXlsx")}
              variables={{ filter, format: "XLSX" }}
            />
            <ExportButton
              mutation={EXPORT_TASKS_MUTATION}
              resultKey="exportTasks"
              label={t("exportCsv")}
              variables={{ filter, format: "CSV" }}
            />
            {canCreateTicket(role) ? (
              <Button
                size="sm"
                nativeButton={false}
                render={<Link href="/jobs/new" />}
              >
                <Plus data-icon="inline-start" />
                {t("createNew")}
              </Button>
            ) : null}
          </>
        }
      />

      <div className={isBoard && wide && selectedTaskId ? "flex gap-4" : ""}>
        <div className="min-w-0 flex-1">
          {/* 1-Click Day Navigation Bar */}
          <section aria-label={t("dayContext")} className="mb-4">
            <p className="mb-2 text-xs tracking-wide text-muted-foreground uppercase">
              {t("dayContext")}
            </p>
            <div className="flex flex-wrap items-center gap-2">
              {DAYS.map((entry) => (
                <Button
                  key={entry.key}
                  variant={day === entry.key ? "default" : "outline"}
                  size="sm"
                  aria-pressed={day === entry.key}
                  onClick={() => {
                    setDay(entry.key);
                    resetPage();
                  }}
                >
                  [{t(entry.key)}]
                </Button>
              ))}
              <Button
                variant={day === "all" ? "default" : "outline"}
                size="sm"
                aria-pressed={day === "all"}
                onClick={() => {
                  setDay("all");
                  resetPage();
                }}
              >
                {t("allDays")}
              </Button>
            </div>
          </section>

          {/* Filters */}
          <section className="mb-4 grid gap-3 border border-border p-4 md:grid-cols-2 lg:grid-cols-4">
            <div className="grid gap-1">
              <Label htmlFor="jobs-state">{t("stateLabel")}</Label>
              <Select
                value={state}
                onValueChange={(value) => {
                  setState(value as StateValue);
                  resetPage();
                }}
                items={[
                  { value: "ALL", label: t("allStates") },
                  ...TICKET_STATE_CODES.map((code) => ({
                    value: code,
                    label: labels.ticketState(code),
                  })),
                ]}
              >
                <SelectTrigger id="jobs-state" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="ALL">{t("allStates")}</SelectItem>
                  {TICKET_STATE_CODES.map((code) => (
                    <SelectItem key={code} value={code}>
                      {labels.ticketState(code)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="grid gap-1">
              <Label htmlFor="jobs-priority">{t("priorityLabel")}</Label>
              <Select
                value={priority}
                onValueChange={(value) => {
                  setPriority(value as PriorityValue);
                  resetPage();
                }}
                items={[
                  { value: "ALL", label: t("allPriorities") },
                  ...(["LOW", "MEDIUM", "HIGH", "URGENT"] as Priority[]).map(
                    (value) => ({ value, label: labels.priority(value) }),
                  ),
                ]}
              >
                <SelectTrigger id="jobs-priority" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="ALL">{t("allPriorities")}</SelectItem>
                  {(["LOW", "MEDIUM", "HIGH", "URGENT"] as Priority[]).map(
                    (value) => (
                      <SelectItem key={value} value={value}>
                        {labels.priority(value)}
                      </SelectItem>
                    ),
                  )}
                </SelectContent>
              </Select>
            </div>

            <div className="grid gap-1">
              <Label htmlFor="jobs-type">{t("typeLabel")}</Label>
              <Select
                value={taskType}
                onValueChange={(value) => {
                  setTaskType(value as TypeValue);
                  resetPage();
                }}
                items={[
                  { value: "ALL", label: t("allTypes") },
                  ...(["HOURLY", "DAILY", "MULTI_DAY"] as TaskType[]).map(
                    (value) => ({ value, label: labels.taskType(value) }),
                  ),
                ]}
              >
                <SelectTrigger id="jobs-type" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="ALL">{t("allTypes")}</SelectItem>
                  {(["HOURLY", "DAILY", "MULTI_DAY"] as TaskType[]).map(
                    (value) => (
                      <SelectItem key={value} value={value}>
                        {labels.taskType(value)}
                      </SelectItem>
                    ),
                  )}
                </SelectContent>
              </Select>
            </div>

            {canFilterOrg ? (
              <div className="grid gap-1">
                <Label htmlFor="jobs-project">{t("projectLabel")}</Label>
                <Select
                  value={projectId}
                  onValueChange={(value) => {
                    setProjectId(value ?? "ALL");
                    resetPage();
                  }}
                  items={[
                    { value: "ALL", label: t("allProjects") },
                    ...(projectsQuery.data?.projects.nodes ?? []).map(
                      (project) => ({
                        value: project.id,
                        label: project.name,
                      }),
                    ),
                  ]}
                >
                  <SelectTrigger id="jobs-project" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="ALL">{t("allProjects")}</SelectItem>
                    {(projectsQuery.data?.projects.nodes ?? []).map(
                      (project) => (
                        <SelectItem key={project.id} value={project.id}>
                          {project.name}
                        </SelectItem>
                      ),
                    )}
                  </SelectContent>
                </Select>
              </div>
            ) : null}

            {canFilterOrg ? (
              <div className="grid gap-1">
                <Label htmlFor="jobs-department">{t("departmentLabel")}</Label>
                <Select
                  value={departmentId}
                  onValueChange={(value) => {
                    setDepartmentId(value ?? "ALL");
                    resetPage();
                  }}
                  items={[
                    { value: "ALL", label: t("allDepartments") },
                    ...(departmentsQuery.data?.departments ?? []).map(
                      (department) => ({
                        value: department.id,
                        label: department.name,
                      }),
                    ),
                  ]}
                >
                  <SelectTrigger id="jobs-department" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="ALL">{t("allDepartments")}</SelectItem>
                    {(departmentsQuery.data?.departments ?? []).map(
                      (department) => (
                        <SelectItem key={department.id} value={department.id}>
                          {department.name}
                        </SelectItem>
                      ),
                    )}
                  </SelectContent>
                </Select>
              </div>
            ) : null}

            <div className="grid gap-1">
              <Label htmlFor="jobs-search">{t("searchLabel")}</Label>
              <Input
                id="jobs-search"
                value={searchInput}
                placeholder={t("searchPlaceholder")}
                onChange={(event) => {
                  setSearchInput(event.target.value);
                  resetPage();
                }}
              />
            </div>

            <div className="flex items-end gap-2">
              <Button
                variant={overdue ? "default" : "outline"}
                size="sm"
                aria-pressed={overdue}
                onClick={() => {
                  setOverdue((value) => !value);
                  resetPage();
                }}
              >
                {t("overdueOnly")}
              </Button>
              <Button
                variant={urgent ? "default" : "outline"}
                size="sm"
                aria-pressed={urgent}
                onClick={() => {
                  setUrgent((value) => !value);
                  resetPage();
                }}
              >
                {t("urgentHourly")}
              </Button>
            </div>
          </section>

          {isBoard ? (
            <>
              {board.error ? (
                <ErrorState error={board.error} onRetry={board.refetch} />
              ) : null}
              {boardBusy ? (
                <LoadingState label={t("loading")} rows={6} />
              ) : null}
              {boardEmpty ? (
                <EmptyState
                  title={t("emptyTitle")}
                  description={t("emptyDescription")}
                />
              ) : null}
              {!boardBusy && !board.error ? (
                <JobsBoard
                  tasks={board.tasks}
                  laneTotals={board.laneTotals}
                  doneHiddenCount={board.doneHiddenCount}
                  selectedTaskId={selectedTaskId}
                  doneWindow={doneWindow}
                  onDoneWindowChange={setDoneWindow}
                  onSelectTask={onSelectCard}
                  onOpenIntent={onOpenIntent}
                  onRefresh={board.refetch}
                />
              ) : null}
            </>
          ) : (
            <ListLayout
              tasks={tasks}
              loading={loading}
              error={error}
              onRetry={refetch}
              onOffsetChange={setOffset}
              translations={{
                t,
                labels,
                fmt,
              }}
            />
          )}
        </div>

        {isBoard && wide ? (
          <TaskPreviewDialog
            task={
              board.tasks.find((task) => task.id === selectedTaskId) ?? null
            }
            open={Boolean(selectedTaskId)}
            onOpenChange={(open) => {
              if (!open) clearSelection();
            }}
          />
        ) : null}
      </div>
    </div>
  );
}

/* ─────────────────────────── List layout ─────────────────────── */

function ListLayout({
  tasks,
  loading,
  error,
  onRetry,
  onOffsetChange,
  translations,
}: {
  tasks: Connection<TaskSummary> | undefined;
  loading: boolean;
  error: unknown;
  onRetry: () => void;
  onOffsetChange: (offset: number) => void;
  translations: {
    t: ReturnType<typeof useTranslations<"jobs.list">>;
    labels: ReturnType<typeof useDomainLabels>;
    fmt: ReturnType<typeof useMesFormat>;
  };
}) {
  const { t, labels, fmt } = translations;
  return (
    <>
      {error ? <ErrorState error={error} onRetry={onRetry} /> : null}

      {loading && !tasks ? (
        <LoadingState label={t("loading")} rows={6} />
      ) : null}

      {tasks && tasks.nodes.length === 0 ? (
        <EmptyState
          title={t("emptyTitle")}
          description={t("emptyDescription")}
        />
      ) : null}

      {tasks && tasks.nodes.length > 0 ? (
        <>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("colTitle")}</TableHead>
                <TableHead className="w-28">{t("colState")}</TableHead>
                <TableHead className="w-20">{t("colPriority")}</TableHead>
                <TableHead className="w-24">{t("colType")}</TableHead>
                <TableHead className="w-20">{t("colProgress")}</TableHead>
                <TableHead className="w-40">{t("colAssignee")}</TableHead>
                <TableHead className="w-40">{t("colDepartment")}</TableHead>
                <TableHead className="w-40">{t("colProject")}</TableHead>
                <TableHead className="w-28">{t("colDeadline")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {tasks.nodes.map((task) => (
                <TableRow key={task.id}>
                  <TableCell>
                    <div className="flex flex-col gap-1">
                      <Link
                        href={`/jobs/tasks/${task.id}`}
                        className="text-foreground hover:text-primary"
                      >
                        {task.title}
                      </Link>
                      {task.badges.map((badge) => (
                        <SecondaryBadge
                          key={badge}
                          badge={badge}
                          progressPercentage={task.progressPercentage}
                        />
                      ))}
                    </div>
                  </TableCell>
                  <TableCell>
                    <div className="flex flex-col gap-1">
                      <StateBadge code={task.state} />
                      {task.isOverdue && task.state !== "OVERDUE" ? (
                        <span className="text-xs text-destructive">
                          {t("overdueMark")}
                        </span>
                      ) : null}
                    </div>
                  </TableCell>
                  <TableCell className="text-xs">
                    {labels.priority(task.priority)}
                  </TableCell>
                  <TableCell className="text-xs">
                    {labels.taskType(task.taskType)}
                  </TableCell>
                  <TableCell className="font-mono text-xs">
                    {task.progressPercentage}%
                  </TableCell>
                  <TableCell className="text-xs">
                    {task.assignedTo?.fullName ?? "—"}
                  </TableCell>
                  <TableCell className="text-xs">
                    {task.department?.name ?? "—"}
                  </TableCell>
                  <TableCell className="text-xs">
                    {task.project?.name ?? t("generalOperations")}
                  </TableCell>
                  <TableCell className="font-mono text-xs">
                    {fmt.dateTime(task.endDate)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <PaginationBar
            className="mt-4"
            pageInfo={tasks.pageInfo}
            limit={PAGE_LIMIT}
            onOffsetChange={onOffsetChange}
          />
        </>
      ) : null}
    </>
  );
}

/* ─────────────────────────── Board data ─────────────────────── */

/**
 * The board's queries: one per lane, each capped at `LANE_LIMIT` rows of that
 * lane ordered by board position, plus the Done lane's unbounded total for the
 * "N older done hidden" note. A single capped query across lanes silently cut
 * the newest cards (the highest positions) once a database held more live
 * work-lane tickets than the cap; per-lane reads keep every lane's tail.
 */
function useBoardLanes({
  filterBase,
  doneWindow,
}: {
  filterBase: TaskFilter;
  doneWindow: DoneWindowValue;
}): {
  tasks: TaskSummary[];
  /** Per-lane count of tickets beyond the rendered page, for the footers. */
  laneTotals: Record<LaneId, number>;
  /** Done tickets outside the current window, for the Done lane's footer. */
  doneHiddenCount: number;
  loading: boolean;
  error: unknown;
  refetch: () => void;
} {
  // The cutoff is computed when the window changes; inside a long-lived tab it
  // can trail the clock by the minutes since the last window switch, which is
  // immaterial for a 7/30-day window.
  const doneWindowStartIso = useMemo(
    () => doneWindowStart(doneWindow)?.toISOString() ?? null,
    [doneWindow],
  );

  const laneQueries = LANES.map((lane) =>
    // biome-ignore lint/correctness/useHookAtTopLevel: LANES is a fixed five-lane constant, so the hook count is stable per render
    useApiQuery<{ tasks: Connection<TaskSummary> }>(
      TASKS_BOARD_QUERY,
      {
        filter: {
          ...filterBase,
          stateIn: [...lane.states],
          ...(lane.windowed && doneWindowStartIso
            ? { completedAfter: doneWindowStartIso }
            : {}),
        },
        orderBy: "BOARD_POSITION_ASC",
        offset: 0,
        limit: lane.windowed ? DONE_LIMIT : LANE_LIMIT,
      },
      { liveArea: "tickets" },
    ),
  );

  const doneTotal = useApiQuery<{
    tasks: { pageInfo: { totalCount: number } };
  }>(
    APP_LANE_TOTAL_QUERY,
    { filter: { ...filterBase, stateIn: ["APP"] } },
    { liveArea: "tickets" },
  );

  const tasks: TaskSummary[] = [];
  const laneTotals = {} as Record<LaneId, number>;
  LANES.forEach((lane, index) => {
    const connection = laneQueries[index]?.data?.tasks;
    const nodes = connection?.nodes ?? [];
    tasks.push(...nodes);
    laneTotals[lane.id] = connection?.pageInfo.totalCount ?? 0;
    if (lane.windowed) {
      laneTotals[lane.id] = Math.max(
        0,
        (doneTotal.data?.tasks.pageInfo.totalCount ?? nodes.length) -
          nodes.length,
      );
    }
  });

  const loading =
    laneQueries.some((query) => query.loading) || doneTotal.loading;
  const error =
    laneQueries.find((query) => query.error)?.error ?? doneTotal.error;

  return {
    tasks,
    laneTotals,
    doneHiddenCount: laneTotals.DONE ?? 0,
    loading,
    error,
    refetch: () => {
      for (const query of laneQueries) query.refetch();
      doneTotal.refetch();
    },
  };
}

/* ─────────────────────────── Small hooks ─────────────────────── */

function usePersistentLayout(): [JobsLayout, (value: JobsLayout) => void] {
  const [layout, setLayoutState] = useState<JobsLayout>("board");
  useEffect(() => {
    const stored = window.localStorage.getItem(LAYOUT_STORAGE_KEY);
    if (stored === "board" || stored === "list") setLayoutState(stored);
  }, []);
  const setLayout = useCallback((value: JobsLayout) => {
    setLayoutState(value);
    window.localStorage.setItem(LAYOUT_STORAGE_KEY, value);
  }, []);
  return [layout, setLayout];
}

function useWideViewport(): boolean {
  const [wide, setWide] = useState(false);
  useEffect(() => {
    const query = window.matchMedia("(min-width: 1024px)");
    setWide(query.matches);
    const listener = (event: MediaQueryListEvent) => setWide(event.matches);
    query.addEventListener("change", listener);
    return () => query.removeEventListener("change", listener);
  }, []);
  return wide;
}
