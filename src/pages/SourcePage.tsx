import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { Header } from "@/components/layout/AdminHeader";
import { DescriptionHover } from "@/components/shared/DescriptionHover";
import { LocationHover } from "@/components/shared/LocationHover";
import { AddSourceModal } from "@/components/sources/AddSourceModal";
import { SourceFilters } from "@/components/sources/SourceFilters";
import { IdPill } from "@/components/ui/Badge";
import { AppLoader } from "@/components/ui/AppLoader";
import { EmptyStateBox } from "@/components/ui/EmptyStateBox";
import { PaginationBar } from "@/components/ui/PaginationBar";
import { ScrollTable } from "@/components/ui/ScrollTable";
import { ThumbImage } from "@/components/ui/ThumbImage";
import { DEFAULT_PAGE_LIMIT } from "@/constants/pagination";
import { PINNED_HEADER, TABLE_HEADER } from "@/constants/table";
import { useAppCatalog, useCatalogSlice } from "@/context/AppCatalogContext";
import { useRolesUsers } from "@/context/RolesUsersContext";
import { useAbortableEffect } from "@/hooks/useAbortableEffect";
import { useApiFeedback } from "@/hooks/useApiFeedback";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import { usePagedList } from "@/hooks/usePagedList";
import { useIsMdUp } from "@/hooks/useMediaQuery";
import {
  isApiConfigured,
  mapApiSourceToSource,
  sourcesApi,
  type ApiSource,
} from "@/lib/api";
import { toCreateSourcePayload } from "@/lib/api/payloads";
import type { ExportRequest } from "@/types/export";
import type { Source } from "@/types/source";
import { cn } from "@/utils/cn";
import { exportFilename } from "@/utils/csvExport";
import { recordRef } from "@/utils/entityIds";
import {
  filterSources,
  getSourceDistributorDisplay,
  getSourceFullAddress,
  getSourceLocation,
  nextSourceId,
  downloadSourcesCsv,
  uniqueSourceLocations,
} from "@/utils/sources";

const EDIT_LINK =
  "cursor-pointer text-[13px] font-semibold text-[#2165D4] hover:underline";
const BODY = "text-[13px] leading-[18px] font-medium text-[#111118]";

const GRID =
  "grid grid-cols-[112px_67px_minmax(0,1.5fr)_minmax(0,1.25fr)_minmax(0,1.2fr)_136px_48px] items-center gap-x-3";

/** Skip paint/layout for offscreen rows while scrolling long source lists. */
const ROW_SCROLL_HINT =
  "[content-visibility:auto] [contain-intrinsic-size:auto_78px]";

function SourcePhoto({
  logoUrl,
  name,
  compact = false,
}: {
  logoUrl: string | null;
  name: string;
  compact?: boolean;
}) {
  return (
    <div
      className={cn(
        "flex shrink-0 items-center justify-center overflow-hidden bg-[#F3F3F1]",
        compact
          ? "size-14 rounded-[10px]"
          : "h-[46px] w-[67px] rounded-[8px]",
      )}
    >
      {logoUrl ? (
        <ThumbImage
          src={logoUrl}
          alt={name}
          width={compact ? 56 : 67}
          height={compact ? 56 : 46}
          className="object-contain"
        />
      ) : compact ? (
        <svg
          width="18"
          height="18"
          viewBox="0 0 18 18"
          fill="none"
          aria-hidden
          className="text-[#C8C8C4]"
        >
          <rect
            x="1.5"
            y="3"
            width="15"
            height="12"
            rx="2"
            stroke="currentColor"
            strokeWidth="1.4"
          />
          <circle cx="6.2" cy="7.2" r="1.2" fill="currentColor" />
          <path
            d="M3.5 13.2 7 9.6l2.2 2.2 1.6-1.5 3.7 3"
            stroke="currentColor"
            strokeWidth="1.4"
            strokeLinejoin="round"
          />
        </svg>
      ) : null}
    </div>
  );
}

/** Put a row back at its original position after a failed delete. */
function reinsertAt<T>(rows: T[], row: T, index: number): T[] {
  const next = [...rows];
  next.splice(Math.min(Math.max(index, 0), next.length), 0, row);
  return next;
}

export default function SourcePage() {
  useDocumentTitle("Source");
  const { sessionPermissions } = useRolesUsers();
  const canCreate = sessionPermissions.sourceCreate;
  const canEdit = sessionPermissions.sourceEdit;
  const canRemove = sessionPermissions.sourceRemove;
  const isMdUp = useIsMdUp();

  const apiConfigured = isApiConfigured();
  const {
    sources: catalogRows,
    distributors,
    setSources,
  } = useAppCatalog();
  const { ready: catalogReady } = useCatalogSlice(
    apiConfigured ? ["distributors"] : ["sources", "distributors"],
  );
  const { notifyApiError, showSuccess } = useApiFeedback();
  const [query, setQuery] = useState("");
  const debouncedQuery = useDebouncedValue(query.trim(), 300);
  const [locationFilter, setLocationFilter] = useState("");
  const [distributorFilter, setDistributorFilter] = useState("");
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Source | null>(null);
  const editRequestRef = useRef(0);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(DEFAULT_PAGE_LIMIT);
  const [total, setTotal] = useState(0);
  const [remoteRows, setRemoteRows] = useState<Source[]>([]);
  const [optionRows, setOptionRows] = useState<Source[]>([]);
  const [loading, setLoading] = useState(apiConfigured);
  const [reloadKey, setReloadKey] = useState(0);

  const distributorsById = useMemo(
    () =>
      new Map(
        distributors.flatMap((entry) =>
          entry.recordId ? [[entry.recordId, entry.name] as const] : [],
        ),
      ),
    [distributors],
  );
  const selectedDistributorId = distributors.find(
    (entry) => entry.name === distributorFilter,
  )?.recordId;
  const clientFiltersActive = Boolean(
    locationFilter || (distributorFilter && !selectedDistributorId),
  );
  const clientPaged = !apiConfigured || clientFiltersActive;
  const rows = apiConfigured
    ? clientFiltersActive
      ? optionRows
      : remoteRows
    : catalogRows;

  const locationOptions = useMemo(
    () => uniqueSourceLocations(apiConfigured ? optionRows : catalogRows),
    [apiConfigured, catalogRows, optionRows],
  );

  const distributorOptions = useMemo(() => {
    const sourceRows = apiConfigured ? optionRows : catalogRows;
    const names = new Set([
      ...sourceRows.map((row) => getSourceDistributorDisplay(row)),
      ...distributors.map((entry) => entry.name),
    ]);
    return Array.from(names).sort();
  }, [apiConfigured, catalogRows, distributors, optionRows]);

  const filtered = useMemo(
    () =>
      filterSources(rows, {
        query: clientPaged ? query : "",
        location: locationFilter,
        distributor: clientPaged ? distributorFilter : "",
      }),
    [
      clientPaged,
      distributorFilter,
      locationFilter,
      query,
      rows,
    ],
  );

  const listWindow = usePagedList(
    filtered,
    `${query}|${locationFilter}|${distributorFilter}|${pageSize}`,
  );
  const visibleRows = clientPaged ? listWindow.visible : remoteRows;
  const paginationPage = clientPaged ? listWindow.page : page;
  const paginationTotal = clientPaged ? listWindow.total : total;
  const paginationSize = clientPaged ? listWindow.pageSize : pageSize;
  const listReady = apiConfigured ? catalogReady && !loading : catalogReady;

  const filterKey = `${debouncedQuery}|${locationFilter}|${distributorFilter}|${pageSize}`;
  const [activeFilterKey, setActiveFilterKey] = useState(filterKey);
  if (filterKey !== activeFilterKey) {
    setActiveFilterKey(filterKey);
    setPage(1);
  }

  const mapSources = useCallback(
    (items: ApiSource[]) =>
      items.map((item, index) =>
        mapApiSourceToSource(item, index, distributorsById),
      ),
    [distributorsById],
  );

  const refreshOptions = useCallback(async () => {
    if (!apiConfigured) return;
    const listed = await sourcesApi.list({ fresh: true });
    setOptionRows(mapSources(listed));
  }, [apiConfigured, mapSources]);

  useEffect(() => {
    if (!apiConfigured || !catalogReady) return;
    void refreshOptions().catch((error) => {
      notifyApiError(error, "Failed to load source filters.");
    });
  }, [apiConfigured, catalogReady, notifyApiError, refreshOptions, reloadKey]);

  useAbortableEffect(
    async (signal) => {
      if (!apiConfigured) {
        setLoading(false);
        return;
      }
      if (!catalogReady) return;
      setLoading(true);
      try {
        if (clientFiltersActive) {
          const listed = await sourcesApi.list({ fresh: true });
          if (signal.aborted) return;
          const mapped = mapSources(listed);
          setOptionRows(mapped);
          setRemoteRows(mapped);
          setTotal(mapped.length);
        } else {
          const result = await sourcesApi.listPage({
            page,
            limit: pageSize,
            search: debouncedQuery || undefined,
            distributorId: selectedDistributorId,
            signal,
          });
          if (signal.aborted) return;
          setRemoteRows(mapSources(result.items));
          setTotal(result.total);
        }
      } catch (error) {
        if (signal.aborted) return;
        notifyApiError(error, "Failed to load sources.");
      } finally {
        if (!signal.aborted) setLoading(false);
      }
    },
    [
      apiConfigured,
      catalogReady,
      clientFiltersActive,
      debouncedQuery,
      mapSources,
      notifyApiError,
      page,
      pageSize,
      reloadKey,
      selectedDistributorId,
    ],
  );

  function openCreate() {
    setEditing(null);
    setModalOpen(true);
  }

  function openEdit(source: Source) {
    const requestId = ++editRequestRef.current;
    setEditing(source);
    setModalOpen(true);
    const pathId = recordRef(source);
    if (!isApiConfigured() || !pathId) return;
    const distributorsById = new Map(
      distributors.flatMap((entry) =>
        entry.recordId ? [[entry.recordId, entry.name] as const] : [],
      ),
    );
    void sourcesApi
      .getById(pathId)
      .then((remote) => {
        if (requestId !== editRequestRef.current) return;
        const mapped = mapApiSourceToSource(remote, 0, distributorsById);
        setEditing((current) =>
          current?.id === source.id ? { ...mapped, id: current.id } : current,
        );
      })
      .catch((error) => {
        if (requestId !== editRequestRef.current) return;
        notifyApiError(error, "Failed to load source details.");
      });
  }

  function closeModal() {
    editRequestRef.current += 1;
    setModalOpen(false);
    setEditing(null);
  }

  function handleRemoveSource() {
    if (!editing) return;
    const id = editing.id;
    const snapshot = editing;
    const index = rows.findIndex((row) => row.id === id);
    setSources((current) => current.filter((row) => row.id !== id));
    if (isApiConfigured()) {
      const pathId = recordRef(editing);
      if (!pathId) {
        setSources((current) => reinsertAt(current, snapshot, index));
        notifyApiError(
          new Error("This source is not linked to a server record."),
          "Failed to delete source.",
        );
        return;
      }
      void sourcesApi
        .remove(pathId)
        .then(() => {
          setReloadKey((current) => current + 1);
        })
        .catch((error) => {
          setSources((current) => reinsertAt(current, snapshot, index));
          notifyApiError(error, "Failed to delete source.");
        });
    }
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-[#FAFAFA]">
      <Header
        title="Source"
        toolbar={
          <SourceFilters
            query={query}
            location={locationFilter}
            distributor={distributorFilter}
            locationOptions={locationOptions}
            distributorOptions={distributorOptions}
            recordCount={paginationTotal}
            onQueryChange={setQuery}
            onLocationChange={setLocationFilter}
            onDistributorChange={setDistributorFilter}
            onAdd={openCreate}
            canCreate={canCreate}
            onExport={async (request: ExportRequest) => {
              const sourceRows = apiConfigured
                ? mapSources(await sourcesApi.list({ fresh: true }))
                : catalogRows;
              const source =
                request.scope === "all"
                  ? sourceRows
                  : filterSources(sourceRows, {
                      query,
                      location: locationFilter,
                      distributor: distributorFilter,
                    });
              downloadSourcesCsv(
                source,
                exportFilename(
                  request.scope === "all" ? "sources-all" : "sources",
                ),
              );
            }}
          />
        }
      />

      <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-[#FAFAFA] px-4 py-5 md:px-7 md:py-5">
        {!listReady ? (
          <AppLoader variant="table" label="Loading sources" />
        ) : isMdUp ? (
          <ScrollTable fill minWidth={910}>
            <div
              className={cn(
                GRID,
                TABLE_HEADER,
                PINNED_HEADER,
                "h-10 border-b border-[#00000014] px-4",
              )}
            >
              <div>Source ID</div>
              <div>Photo</div>
              <div className="pl-3">Name</div>
              <div>Location</div>
              <div>Distributor</div>
              <div>Description</div>
              <div aria-hidden />
            </div>

            {filtered.length === 0 ? (
              <div className="col-span-full">
                <EmptyStateBox
                  variant="solid"
                  className="min-h-0 rounded-none border-0 px-4 py-10 text-[13px]"
                >
                  No sources found
                </EmptyStateBox>
              </div>
            ) : null}

            {visibleRows.map((row, index) => {
              const isLast = index === visibleRows.length - 1;

              return (
                <div
                  key={row.id}
                  className={cn(
                    GRID,
                    ROW_SCROLL_HINT,
                    "h-[78px] px-4",
                    !isLast && "border-b border-[#00000014]",
                  )}
                >
                  <IdPill>{row.id}</IdPill>

                  <SourcePhoto logoUrl={row.logoUrl} name={row.name} />

                  <div className={cn(BODY, "min-w-0 truncate pl-3")}>
                    {row.name}
                  </div>
                  <LocationHover
                    className={BODY}
                    fullAddress={getSourceFullAddress(row)}
                  >
                    {getSourceLocation(row)}
                  </LocationHover>
                  <div className={cn(BODY, "min-w-0 truncate")}>
                    {getSourceDistributorDisplay(row)}
                  </div>
                  <DescriptionHover description={row.description} />
                  {canEdit ? (
                    <button
                      type="button"
                      onClick={() => openEdit(row)}
                      className={cn(EDIT_LINK, "justify-self-end")}
                      aria-label={`Edit ${row.name}`}
                    >
                      Edit
                    </button>
                  ) : (
                    <span />
                  )}
                </div>
              );
            })}
          </ScrollTable>
        ) : (
          <div className="min-h-0 flex-1 space-y-2 overflow-auto">
            {filtered.length === 0 ? (
              <EmptyStateBox
                variant="solid"
                className="rounded-[12px] px-4 py-10 text-[13px]"
              >
                No sources found
              </EmptyStateBox>
            ) : null}
            {visibleRows.map((row) => (
              <div
                key={row.id}
                className={cn(
                  ROW_SCROLL_HINT,
                  "rounded-[12px] border border-[#00000014] bg-white p-3.5",
                )}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex min-w-0 items-center gap-3">
                    <SourcePhoto
                      compact
                      logoUrl={row.logoUrl}
                      name={row.name}
                    />
                    <div className="min-w-0">
                      <IdPill>{row.id}</IdPill>
                      <div className={cn(BODY, "mt-2 truncate")}>
                        {row.name}
                      </div>
                      <LocationHover
                        className={cn(BODY, "mt-1")}
                        fullAddress={getSourceFullAddress(row)}
                      >
                        {getSourceLocation(row)}
                      </LocationHover>
                      <div className={cn(BODY, "mt-0.5 truncate")}>
                        {getSourceDistributorDisplay(row)}
                      </div>
                    </div>
                  </div>
                  {canEdit ? (
                    <button
                      type="button"
                      onClick={() => openEdit(row)}
                      className={EDIT_LINK}
                    >
                      Edit
                    </button>
                  ) : null}
                </div>
              </div>
            ))}
          </div>
        )}
        {!listReady ? null : (
          <PaginationBar
            page={paginationPage}
            total={paginationTotal}
            pageSize={paginationSize}
            onPageChange={(nextPage) => {
              if (clientPaged) listWindow.setPage(nextPage);
              else setPage(nextPage);
            }}
            onPageSizeChange={(nextSize) => {
              setPageSize(nextSize);
              setPage(1);
              listWindow.setPageSize(nextSize);
            }}
          />
        )}
      </div>

      <AddSourceModal
        open={modalOpen}
        source={editing}
        onClose={closeModal}
        onRemove={canRemove ? handleRemoveSource : undefined}
        onSave={async (source) => {
            editRequestRef.current += 1;
            if (isApiConfigured()) {
              if (!source.distributorId) {
                notifyApiError(
                  new Error(
                    "Select a distributor before saving to the server.",
                  ),
                );
                return;
              }
              try {
                const payload = toCreateSourcePayload(source, distributors);
                if (editing) {
                  const pathId = recordRef(editing);
                  if (!pathId) {
                    throw new Error(
                      "This source is not linked to a server record. Reload the page and try again.",
                    );
                  }
                  const updated = await sourcesApi.update(pathId, payload);
                  const mapped = mapApiSourceToSource(
                    updated,
                    0,
                    new Map([[source.distributorId, source.distributor]]),
                  );
                  setSources((current) =>
                    current.map((row) =>
                      row.id === editing.id
                        ? {
                            ...source,
                            id: editing.id,
                            recordId: mapped.recordId ?? editing.recordId,
                            logoUrl: mapped.logoUrl || source.logoUrl,
                          }
                        : row,
                    ),
                  );
                } else {
                  const created = await sourcesApi.create(payload);
                  const mapped = mapApiSourceToSource(
                    created,
                    0,
                    new Map([[source.distributorId, source.distributor]]),
                  );
                  setSources((current) => [
                    {
                      ...source,
                      id: mapped.id || source.id,
                      recordId: mapped.recordId,
                      logoUrl: mapped.logoUrl || source.logoUrl,
                    },
                    ...current,
                  ]);
                }
                showSuccess(editing ? "Source updated." : "Source created.");
                closeModal();
                setReloadKey((current) => current + 1);
                return;
              } catch (error) {
                notifyApiError(error, "Failed to save source.");
                return;
              }
            }

            setSources((current) => {
              if (editing) {
                return current.map((row) =>
                  row.id === editing.id ? { ...source, id: editing.id } : row,
                );
              }
              return [{ ...source, id: nextSourceId(current) }, ...current];
            });
            closeModal();
        }}
      />
    </div>
  );
}
