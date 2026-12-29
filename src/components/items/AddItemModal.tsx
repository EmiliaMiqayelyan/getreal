import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { CloudUpload, Image as ImageIcon, X } from "lucide-react";

import { ManageSubcategoriesModal } from "@/components/items/ManageSubcategoriesModal";
import { LimitOrderQuantityCheckbox } from "@/components/products/LimitOrderQuantityCheckbox";
import { Button } from "@/components/ui/Button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { INVALID_FIELD_BORDER } from "@/components/ui/FormField";
import { Input } from "@/components/ui/Input";
import { Select } from "@/components/ui/Select";
import { useAppCatalog } from "@/context/AppCatalogContext";
import { useScrollLock } from "@/hooks/useScrollLock";
import { findSubcategoryIdByName } from "@/lib/api/mappers";
import {
  CASE_BY_OPTIONS,
  PIECE_WEIGHT_OPTIONS,
  SOURCE_PER_OPTIONS,
  pieceWeightLabel,
  type CaseBy,
  type Item,
  type ItemPhoto,
  type SourcePer,
} from "@/types/item";
import { resolveDistributorId } from "@/utils/distributorSync";
import { resolveSourceId, sourceNamesForDistributor } from "@/utils/sources";
import { categoryNamesFromCatalog } from "@/utils/categories";
import { cn } from "@/utils/cn";
import { selectPrimaryPhoto } from "@/utils/items";
import {
  firstItemFormErrorField,
  hasItemFormErrors,
  ITEM_DESCRIPTION_MAX,
  ITEM_PHOTO_MAX,
  MERCHANDISE_WEIGHT_MAX,
  validateItemForm,
  type ItemFormErrors,
} from "@/utils/itemForm";
import {
  calcFinalMarginPercent,
  calcPricingBreakdown,
  formatCalculatedMoney,
  formatFinalMarginPercent,
  formatMoneyInput,
  parseContentsInput,
  parseDecimalInput,
  parseMoneyInput,
  pricingFormulaLines,
  type PricingCaseBy,
  type PricingSourcePer,
} from "@/utils/itemPricing";
import { subcategoriesForCategory } from "@/utils/subcategories";

const FIELD_LABEL = "text-[11px] font-semibold text-[#2E2E2E]";
const INVALID_BORDER = INVALID_FIELD_BORDER;
/** Read-only calculated fields - solid gray, no border (matches design). */
const READONLY_FIELD =
  "h-[33.75px] rounded-[9.38px] border border-transparent bg-[#F3F3F1] text-[13px] text-[#6B6B6B]";

type AddItemModalProps = {
  open: boolean;
  onClose: () => void;
  onSave: (item: Item) => void | Promise<void>;
  /** Delete the item being edited. Edit mode only. */
  onDelete?: () => void | Promise<void>;
  /** Name, category, and other non-price fields. */
  canEditDetails?: boolean;
  /** Selling price field. */
  canEditPricing?: boolean;
  /** Show the save button. */
  canSave?: boolean;
  item?: Item | null;
  /** Linked Products for Sale setting. Hidden while creating a new item. */
  limitOrderQuantityToInventory?: boolean;
  canToggleInventoryLimit?: boolean;
  inventoryLimitHint?: string;
  onToggleInventoryLimit?: (enabled: boolean) => void;
};

function uid() {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

function revokeAllBlobUrls(urls: Set<string>) {
  for (const url of urls) URL.revokeObjectURL(url);
  urls.clear();
}

function FieldError({ message }: { message?: string }) {
  if (!message) return null;
  return <p className="text-danger mt-1 text-[11px]">{message}</p>;
}

export function AddItemModal({
  open,
  onClose,
  onSave,
  onDelete,
  canEditDetails = true,
  canEditPricing = true,
  canSave = true,
  item = null,
  limitOrderQuantityToInventory = false,
  canToggleInventoryLimit = false,
  inventoryLimitHint,
  onToggleInventoryLimit,
}: AddItemModalProps) {
  const fileRef = useRef<HTMLInputElement>(null);
  const isEdit = Boolean(item);
  useScrollLock(open);
  const {
    distributors,
    sources: catalogSources,
    categories,
    subcategoriesByCategory,
    subcategoryRecords,
  } = useAppCatalog();

  const categoryOptions = useMemo(
    () => categoryNamesFromCatalog(categories),
    [categories],
  );

  const [distributor, setDistributor] = useState("");
  const [source, setSource] = useState("");
  const [category, setCategory] = useState("");
  const [subcategory, setSubcategory] = useState("");
  const [name, setName] = useState("");
  const [preorderInfo, setPreorderInfo] = useState("");
  const [merchandisingName, setMerchandisingName] = useState("");
  const [description, setDescription] = useState("");
  const [photos, setPhotos] = useState<ItemPhoto[]>([]);
  const [sourcePer, setSourcePer] = useState<SourcePer | "">("");
  const [caseBy, setCaseBy] = useState<CaseBy | "">("");
  const [pieceWeightOz, setPieceWeightOz] = useState("");
  const [merchandiseWeight, setMerchandiseWeight] = useState("");
  const [caseWeightLbs, setCaseWeightLbs] = useState("");
  const [buyingPrice, setBuyingPrice] = useState("");
  const [contents, setContents] = useState("");
  const [sellingPrice, setSellingPrice] = useState("");
  const [errors, setErrors] = useState<ItemFormErrors>({});
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [manageSubcategoriesOpen, setManageSubcategoriesOpen] = useState(false);
  const formDirtyRef = useRef(false);
  /** blob: preview URLs created here and not yet handed to onSave. */
  const ownedBlobUrlsRef = useRef(new Set<string>());

  const distributorOptions = useMemo(
    () => distributors.map((entry) => entry.name).sort(),
    [distributors],
  );

  const sourceOptions = useMemo(() => {
    if (!distributor) return [];
    return sourceNamesForDistributor(catalogSources, distributor);
  }, [catalogSources, distributor]);

  const subcategoryOptions = useMemo(
    () => subcategoriesForCategory(subcategoriesByCategory, category),
    [category, subcategoriesByCategory],
  );

  function handleDistributorChange(value: string) {
    setDistributor(value);
    if (errors.distributor) {
      setErrors((current) => ({ ...current, distributor: undefined }));
    }
    if (
      source &&
      !sourceNamesForDistributor(catalogSources, value).includes(source)
    ) {
      setSource("");
      if (errors.source) {
        setErrors((current) => ({ ...current, source: undefined }));
      }
    }
  }

  const buying = parseMoneyInput(buyingPrice);
  const qty = parseContentsInput(contents);
  const weightOz = Number(pieceWeightOz) || 0;
  const caseLbs = parseDecimalInput(caseWeightLbs);
  const pricing = calcPricingBreakdown({
    sourcePer: sourcePer as PricingSourcePer | "",
    caseBy: caseBy as PricingCaseBy | "",
    buyingPrice: buying,
    pieceWeightOz: weightOz,
    caseWeightLbs: caseLbs,
    piecesPerCase: qty,
  });
  const sell = parseMoneyInput(sellingPrice);
  const finalMargin = calcFinalMarginPercent(sell, pricing.costPerPiece);
  const formulaLines = pricingFormulaLines({
    sourcePer: sourcePer as PricingSourcePer | "",
    caseBy: caseBy as PricingCaseBy | "",
    buyingPrice: buying,
    pieceWeightOz: weightOz,
    caseWeightLbs: caseLbs,
    piecesPerCase: qty,
    costPerLb: pricing.costPerLb,
    costPerPiece: pricing.costPerPiece,
  });

  useEffect(() => {
    if (!open) {
      formDirtyRef.current = false;
      return;
    }
    const markDirty = () => {
      formDirtyRef.current = true;
    };
    document.addEventListener("pointerdown", markDirty, true);
    document.addEventListener("keydown", markDirty, true);
    return () => {
      document.removeEventListener("pointerdown", markDirty, true);
      document.removeEventListener("keydown", markDirty, true);
    };
  }, [open]);

  useEffect(() => {
    if (!open || formDirtyRef.current) return;

    setErrors({});
    setSaving(false);
    savingRef.current = false;
    setConfirmDelete(false);
    setDeleting(false);

    if (item) {
      setDistributor(item.distributor);
      setSource(item.source);
      setCategory(item.category);
      setSubcategory(item.subcategory || "");
      setName(item.name);
      setPreorderInfo(item.preorderInfo);
      setMerchandisingName(item.merchandisingName);
      setDescription(item.description);
      setPhotos(item.photos.map((photo) => ({ ...photo })));
      setSourcePer(item.sourcePer);
      setCaseBy(item.caseBy);
      setPieceWeightOz(
        item.pieceWeightOz > 0 ? String(item.pieceWeightOz) : "",
      );
      setMerchandiseWeight(item.merchandiseWeight);
      setCaseWeightLbs(
        item.caseWeightLbs > 0
          ? item.caseWeightLbs % 1 === 0
            ? String(item.caseWeightLbs)
            : item.caseWeightLbs.toFixed(2)
          : "",
      );
      setBuyingPrice(formatMoneyInput(item.buyingPrice));
      setContents(item.contents > 0 ? String(item.contents) : "");
      setSellingPrice(formatMoneyInput(item.sellingPrice));
      return;
    }

    setDistributor("");
    setSource("");
    setCategory("");
    setSubcategory("");
    setName("");
    setPreorderInfo("");
    setMerchandisingName("");
    setDescription("");
    setPhotos([]);
    setSourcePer("");
    setCaseBy("");
    setPieceWeightOz("");
    setMerchandiseWeight("");
    setCaseWeightLbs("");
    setBuyingPrice("");
    setContents("");
    setSellingPrice("");
    setManageSubcategoriesOpen(false);
  }, [item, open]);

  useEffect(() => {
    if (!open) return;
    // Revoke unsaved previews when the modal closes or unmounts.
    const owned = ownedBlobUrlsRef.current;
    return () => revokeAllBlobUrls(owned);
  }, [open]);

  function revokeOwnedBlobUrl(url: string) {
    if (!ownedBlobUrlsRef.current.delete(url)) return;
    URL.revokeObjectURL(url);
  }

  if (!open) return null;

  function handleClose() {
    setErrors({});
    setManageSubcategoriesOpen(false);
    onClose();
  }

  async function handleDelete() {
    if (!onDelete || deleting) return;
    setDeleting(true);
    try {
      await onDelete();
    } finally {
      setDeleting(false);
    }
  }

  async function handleSave() {
    if (savingRef.current) return;
    const nextErrors = validateItemForm({
      name,
      merchandisingName,
      distributor,
      source,
      category,
      subcategory,
      description,
      photosCount: photos.length,
      sourcePer,
      caseBy,
      pieceWeightOz,
      merchandiseWeight,
      caseWeightLbs,
      buyingPrice,
      contents,
      sellingPrice,
      distributorOptions,
      sourceOptions,
      categoryOptions,
      subcategoryOptions,
    });

    if (hasItemFormErrors(nextErrors)) {
      setErrors(nextErrors);
      const firstField = firstItemFormErrorField(nextErrors);
      if (firstField) {
        requestAnimationFrame(() => {
          document
            .querySelector(`[data-field="${firstField}"]`)
            ?.scrollIntoView({ behavior: "smooth", block: "center" });
        });
      }
      return;
    }

    setErrors({});
    const resolvedSourcePer = sourcePer as SourcePer;
    const resolvedPieceOz = resolvedSourcePer === "Unit" ? weightOz : 0;
    const resolvedCaseBy =
      resolvedSourcePer === "Case" ? (caseBy as CaseBy) : "";
    const resolvedCaseLbs =
      resolvedSourcePer === "Case" && resolvedCaseBy === "Lbs / case"
        ? caseLbs
        : 0;
    const resolvedContents = resolvedSourcePer === "Case" ? qty : 1;
    const resolvedSingleUnit =
      resolvedSourcePer === "Unit"
        ? pieceWeightLabel(resolvedPieceOz) || "Each"
        : "";

    savingRef.current = true;
    setSaving(true);
    // Saved previews may still be shown by the parent; stop owning them.
    for (const photo of photos) ownedBlobUrlsRef.current.delete(photo.url);
    try {
      await onSave({
        id: item?.id ?? "IT-TEMP",
        name: name.trim(),
        merchandisingName: merchandisingName.trim(),
        description: description.trim(),
        preorderInfo: preorderInfo.trim(),
        category,
        subcategory,
        subcategoryId: findSubcategoryIdByName(
          subcategoryRecords,
          category,
          subcategory,
        ),
        distributor,
        distributorId: resolveDistributorId(distributor, distributors),
        source,
        sourceId: resolveSourceId(source, catalogSources) ?? item?.sourceId,
        sourcePer: resolvedSourcePer,
        caseBy: resolvedCaseBy,
        pieceWeightOz: resolvedPieceOz,
        merchandiseWeight: merchandiseWeight.trim(),
        caseWeightLbs: resolvedCaseLbs,
        buyingPrice: buying,
        contents: resolvedContents,
        singleItemUnit: resolvedSingleUnit,
        sellingPrice: sell,
        photos,
      });
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto overscroll-none p-6">
      <button
        type="button"
        aria-label="Close overlay"
        className="absolute inset-0 bg-[#333333]/55"
        onClick={handleClose}
      />

      <div
        role="dialog"
        aria-modal="true"
        data-scroll-lock-allow
        className="relative z-10 my-4 flex max-h-[calc(100dvh-3rem)] w-full max-w-[680px] flex-col overflow-hidden overscroll-contain rounded-[14px] bg-white shadow-2xl"
      >
        <div className="flex items-center justify-between border-b border-[#00000014] px-6 pt-5 pb-3">
          <h2 className="text-[20px] font-semibold tracking-tight text-[#111118]">
            {isEdit ? "Edit Item" : "Add Item"}
          </h2>
          <button
            type="button"
            aria-label="Close"
            onClick={handleClose}
            className="cursor-pointer rounded-md p-1 text-[#8A8A8A] hover:bg-[#F5F5F3]"
          >
            <X size={18} />
          </button>
        </div>

        <div
          className={cn(
            "flex-1 space-y-6 overflow-auto px-6 pt-4 pb-5",
            !canEditDetails && "pointer-events-none opacity-80 select-none",
          )}
        >
          <section>
            <h3 className="mb-3 text-[11px] font-semibold tracking-[0.06em] text-[#6B7180] uppercase">
              Basic Info
            </h3>
            <div className="space-y-3">
              <div className="grid gap-3 sm:grid-cols-2">
                <div data-field="distributor">
                  <Field label="Distributor" required>
                    <Select
                      value={distributor}
                      onChange={handleDistributorChange}
                      className="w-full"
                      aria-label="Distributor"
                      placeholder="Select"
                      buttonClassName={cn(errors.distributor && INVALID_BORDER)}
                      options={[
                        { value: "", label: "Select" },
                        ...distributorOptions.map((entry) => ({
                          value: entry,
                          label: entry,
                        })),
                      ]}
                    />
                  </Field>
                  <FieldError message={errors.distributor} />
                </div>
                <div data-field="source">
                  <Field label="Source" required>
                    <Select
                      value={source}
                      onChange={(value) => {
                        setSource(value);
                        if (errors.source) {
                          setErrors((current) => ({
                            ...current,
                            source: undefined,
                          }));
                        }
                      }}
                      disabled={!distributor}
                      className="w-full"
                      aria-label="Source"
                      placeholder={
                        distributor ? "Select" : "Select distributor first"
                      }
                      buttonClassName={cn(errors.source && INVALID_BORDER)}
                      options={[
                        { value: "", label: "Select" },
                        ...sourceOptions.map((entry) => ({
                          value: entry,
                          label: entry,
                        })),
                      ]}
                    />
                  </Field>
                  <FieldError message={errors.source} />
                </div>
                <div data-field="category">
                  <Field label="Category" required>
                    <Select
                      value={category}
                      onChange={(value) => {
                        setCategory(value);
                        setSubcategory("");
                        setErrors((current) => ({
                          ...current,
                          category: undefined,
                          subcategory: undefined,
                        }));
                      }}
                      className="w-full"
                      aria-label="Category"
                      placeholder="Select"
                      buttonClassName={cn(errors.category && INVALID_BORDER)}
                      options={[
                        { value: "", label: "Select" },
                        ...categoryOptions.map((entry) => ({
                          value: entry,
                          label: entry,
                        })),
                      ]}
                    />
                  </Field>
                  <FieldError message={errors.category} />
                </div>
                <div data-field="subcategory">
                  <div className="mb-1.5 flex items-center justify-between gap-2">
                    <label className={FIELD_LABEL}>
                      Subcategory
                      <span className="text-danger"> *</span>
                    </label>
                    <button
                      type="button"
                      disabled={!category}
                      onClick={() => setManageSubcategoriesOpen(true)}
                      className="cursor-pointer text-[12px] font-medium text-[#2165D4] hover:underline disabled:cursor-not-allowed disabled:text-[#B0B0B0] disabled:no-underline"
                    >
                      Manage
                    </button>
                  </div>
                  <Select
                    value={subcategory}
                    onChange={(value) => {
                      setSubcategory(value);
                      if (errors.subcategory) {
                        setErrors((current) => ({
                          ...current,
                          subcategory: undefined,
                        }));
                      }
                    }}
                    disabled={!category}
                    className="w-full"
                    aria-label="Subcategory"
                    placeholder={
                      category
                        ? subcategoryOptions.length
                          ? "Select"
                          : "Add via Manage"
                        : "Select category first"
                    }
                    buttonClassName={cn(errors.subcategory && INVALID_BORDER)}
                    options={[
                      { value: "", label: "Select" },
                      ...subcategoryOptions.map((entry) => ({
                        value: entry,
                        label: entry,
                      })),
                    ]}
                  />
                  <FieldError message={errors.subcategory} />
                </div>
              </div>
              <div data-field="name">
                <Field label="Item Name" required>
                  <Input
                    value={name}
                    onChange={(event) => {
                      setName(event.target.value);
                      if (errors.name) {
                        setErrors((current) => ({
                          ...current,
                          name: undefined,
                        }));
                      }
                    }}
                    className={cn("w-full", errors.name && INVALID_BORDER)}
                  />
                </Field>
                <FieldError message={errors.name} />
              </div>
              <Field label="Item Pre-order Information">
                <textarea
                  value={preorderInfo}
                  onChange={(event) => setPreorderInfo(event.target.value)}
                  rows={3}
                  className="min-h-[80px] w-full resize-y rounded-[8px] border border-[#00000014] px-3 py-2.5 text-[13px] leading-relaxed text-[#111118] outline-none"
                />
              </Field>
            </div>
          </section>

          <section className="border-t border-[#00000014] pt-5">
            <h3 className="mb-3 text-[11px] font-semibold tracking-[0.06em] text-[#6B7180] uppercase">
              Merchandising
            </h3>
            <div className="space-y-3">
              <div data-field="merchandisingName">
                <Field label="Merchandising Name" required>
                  <Input
                    value={merchandisingName}
                    onChange={(event) => {
                      setMerchandisingName(event.target.value);
                      if (errors.merchandisingName) {
                        setErrors((current) => ({
                          ...current,
                          merchandisingName: undefined,
                        }));
                      }
                    }}
                    placeholder="e.g. Wagyu Aged Tenderloin Steak"
                    className={cn(
                      "w-full",
                      errors.merchandisingName && INVALID_BORDER,
                    )}
                  />
                </Field>
                <FieldError message={errors.merchandisingName} />
              </div>
              <div data-field="description">
                <Field label="Item Description">
                  <textarea
                    value={description}
                    maxLength={ITEM_DESCRIPTION_MAX}
                    onChange={(event) => {
                      setDescription(
                        event.target.value.slice(0, ITEM_DESCRIPTION_MAX),
                      );
                      if (errors.description) {
                        setErrors((current) => ({
                          ...current,
                          description: undefined,
                        }));
                      }
                    }}
                    rows={4}
                    className={cn(
                      "min-h-[100px] w-full resize-y rounded-[8px] border border-[#00000014] px-3 py-2.5 text-[13px] leading-relaxed text-[#111118] outline-none",
                      errors.description && INVALID_BORDER,
                    )}
                  />
                  <p className="mt-1 text-right text-[11px] font-medium text-[#8A8A8A]">
                    {description.length}/{ITEM_DESCRIPTION_MAX}
                  </p>
                </Field>
                <FieldError message={errors.description} />
              </div>

              {isEdit ? (
                <div className="rounded-[10px] border border-[#00000014] px-3.5 py-3">
                  <LimitOrderQuantityCheckbox
                    id={`limit-qty-item-${item?.id ?? "edit"}`}
                    checked={limitOrderQuantityToInventory}
                    disabled={
                      !canToggleInventoryLimit || !onToggleInventoryLimit
                    }
                    onCheckedChange={(enabled) =>
                      onToggleInventoryLimit?.(enabled)
                    }
                  />
                  <p className="mt-2 text-[12px] leading-relaxed text-[#6B6B6B]">
                    {inventoryLimitHint ??
                      "When this is on, customers cannot order more units than are currently available in inventory."}
                  </p>
                </div>
              ) : null}

              <div data-field="photos">
                <div className="mb-3 flex items-center justify-between gap-3">
                  <h4 className="text-[11px] font-semibold tracking-[0.06em] text-[#6B7180] uppercase">
                    Upload Item Photos
                    <span className="text-danger"> *</span>
                  </h4>
                  <div className="flex items-center gap-3">
                    <span className="text-[13px] font-medium text-[#000000]">
                      {photos.length}/{ITEM_PHOTO_MAX}
                    </span>
                    <Button
                      variant="dark"
                      size="sm"
                      disabled={photos.length >= ITEM_PHOTO_MAX}
                      onClick={() => fileRef.current?.click()}
                    >
                      <CloudUpload size={14} />
                      Upload Photo
                    </Button>
                  </div>
                  <input
                    ref={fileRef}
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(event) => {
                      const file = event.target.files?.[0];
                      if (!file || photos.length >= ITEM_PHOTO_MAX) return;
                      const previewUrl = URL.createObjectURL(file);
                      ownedBlobUrlsRef.current.add(previewUrl);
                      setPhotos((current) =>
                        selectPrimaryPhoto([
                          ...current,
                          {
                            id: uid(),
                            url: previewUrl,
                            name: file.name,
                            file,
                            isPrimary: current.length === 0,
                          },
                        ]),
                      );
                      if (errors.photos) {
                        setErrors((current) => ({
                          ...current,
                          photos: undefined,
                        }));
                      }
                      event.target.value = "";
                    }}
                  />
                </div>

                {photos.length === 0 ? (
                  <button
                    type="button"
                    disabled={photos.length >= ITEM_PHOTO_MAX}
                    onClick={() => fileRef.current?.click()}
                    className={cn(
                      "flex h-[100px] w-[160px] cursor-pointer items-center justify-center rounded-[10px] border border-dashed bg-[#FAFAF8] text-[#C0C0BC] transition-colors disabled:cursor-not-allowed disabled:opacity-40",
                      errors.photos
                        ? "border-danger hover:border-danger"
                        : "border-[#00000014] hover:border-[#00000014]",
                    )}
                  >
                    <ImageIcon size={28} />
                  </button>
                ) : (
                  <div className="flex flex-wrap gap-3">
                    {photos.map((photo, index) => {
                      const isSelected =
                        Boolean(photo.isPrimary) ||
                        (index === 0 &&
                          photos.every((entry) => !entry.isPrimary));
                      return (
                        <div key={photo.id} className="w-[160px]">
                          <div className="h-[100px] overflow-hidden rounded-[8px] border border-[#00000014]">
                            <img
                              src={photo.url}
                              alt={photo.name}
                              className="size-full object-cover"
                            />
                          </div>
                          <div className="mt-1.5 flex items-center gap-3">
                            {isSelected ? (
                              <span className="text-[12px] font-medium text-[#8A8A8A]">
                                Selected
                              </span>
                            ) : (
                              <button
                                type="button"
                                onClick={() =>
                                  setPhotos((current) =>
                                    selectPrimaryPhoto(current, photo.id),
                                  )
                                }
                                className="cursor-pointer text-[12px] font-medium text-[#2165D4] hover:underline"
                              >
                                Make primary
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => {
                                revokeOwnedBlobUrl(photo.url);
                                setPhotos((current) =>
                                  selectPrimaryPhoto(
                                    current.filter(
                                      (entry) => entry.id !== photo.id,
                                    ),
                                  ),
                                );
                              }}
                              className="cursor-pointer text-[12px] font-medium text-[#E25B5B] hover:underline"
                            >
                              Delete
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
                <FieldError message={errors.photos} />
              </div>
            </div>
          </section>

          <section className="border-t border-[#00000014] pt-5">
            <h3 className="mb-3 text-[11px] font-semibold tracking-[0.06em] text-[#6B7180] uppercase">
              Pricing
            </h3>
            <div className="space-y-3">
              {/* Step 1: Source per always visible. Unit/Case fields reveal after. */}
              <div className="grid gap-3 sm:grid-cols-3">
                <div data-field="sourcePer">
                  <Field label="Source per" required>
                    <Select
                      value={sourcePer}
                      onChange={(value) => {
                        const next = value as SourcePer | "";
                        setSourcePer(next);
                        setCaseBy("");
                        setCaseWeightLbs("");
                        setContents("");
                        setPieceWeightOz("");
                        if (errors.sourcePer || errors.caseBy) {
                          setErrors((current) => ({
                            ...current,
                            sourcePer: undefined,
                            caseBy: undefined,
                          }));
                        }
                      }}
                      className="w-full"
                      aria-label="Source per"
                      placeholder="Select"
                      buttonClassName={cn(errors.sourcePer && INVALID_BORDER)}
                      options={[
                        { value: "", label: "Select" },
                        ...SOURCE_PER_OPTIONS.map((entry) => ({
                          value: entry,
                          label: entry,
                        })),
                      ]}
                    />
                  </Field>
                  <FieldError message={errors.sourcePer} />
                </div>

                {sourcePer === "Unit" ? (
                  <>
                    <div data-field="buyingPrice">
                      <Field label="Price per lb" required>
                        <MoneyInput
                          value={buyingPrice}
                          placeholder="0.00"
                          onChange={(value) => {
                            setBuyingPrice(sanitizeMoneyTyping(value));
                            if (errors.buyingPrice) {
                              setErrors((current) => ({
                                ...current,
                                buyingPrice: undefined,
                              }));
                            }
                          }}
                          invalid={Boolean(errors.buyingPrice)}
                        />
                      </Field>
                      <FieldError message={errors.buyingPrice} />
                    </div>
                    <div data-field="pieceWeightOz">
                      <Field label="Piece weight" required>
                        <Select
                          value={pieceWeightOz}
                          onChange={(value) => {
                            setPieceWeightOz(value);
                            if (errors.pieceWeightOz) {
                              setErrors((current) => ({
                                ...current,
                                pieceWeightOz: undefined,
                              }));
                            }
                          }}
                          className="w-full"
                          aria-label="Piece weight"
                          placeholder="Select"
                          buttonClassName={cn(
                            errors.pieceWeightOz && INVALID_BORDER,
                          )}
                          options={[
                            { value: "", label: "Select" },
                            ...PIECE_WEIGHT_OPTIONS.map((entry) => ({
                              value: String(entry.oz),
                              label: entry.label,
                            })),
                          ]}
                        />
                      </Field>
                      <FieldError message={errors.pieceWeightOz} />
                    </div>
                  </>
                ) : null}

                {sourcePer === "Case" ? (
                  <div data-field="caseBy">
                    <Field label="Case by" required>
                      <Select
                        value={caseBy}
                        onChange={(value) => {
                          const next = value as CaseBy | "";
                          setCaseBy(next);
                          if (next !== "Lbs / case") {
                            setCaseWeightLbs("");
                          }
                          if (errors.caseBy || errors.caseWeightLbs) {
                            setErrors((current) => ({
                              ...current,
                              caseBy: undefined,
                              caseWeightLbs: undefined,
                            }));
                          }
                        }}
                        className="w-full"
                        aria-label="Case by"
                        placeholder="Select"
                        buttonClassName={cn(errors.caseBy && INVALID_BORDER)}
                        options={[
                          { value: "", label: "Select" },
                          ...CASE_BY_OPTIONS.map((entry) => ({
                            value: entry,
                            label: entry,
                          })),
                        ]}
                      />
                    </Field>
                    <FieldError message={errors.caseBy} />
                  </div>
                ) : null}

                {sourcePer === "Case" && caseBy ? (
                  <div data-field="buyingPrice">
                    <Field label="Case price" required>
                      <MoneyInput
                        value={buyingPrice}
                        placeholder="0.00"
                        onChange={(value) => {
                          setBuyingPrice(sanitizeMoneyTyping(value));
                          if (errors.buyingPrice) {
                            setErrors((current) => ({
                              ...current,
                              buyingPrice: undefined,
                            }));
                          }
                        }}
                        invalid={Boolean(errors.buyingPrice)}
                      />
                    </Field>
                    <FieldError message={errors.buyingPrice} />
                  </div>
                ) : null}
              </div>

              {/* Unit: calculated row + selling, then final margin */}
              {sourcePer === "Unit" ? (
                <>
                  <div className="grid gap-3 sm:grid-cols-3">
                    <Field label="Cost per piece">
                      <CalculatedMoney
                        value={formatCalculatedMoney(pricing.costPerPiece)}
                      />
                    </Field>
                    <Field label="40% Margin Suggested Price">
                      <CalculatedMoney
                        value={formatCalculatedMoney(pricing.suggestedPrice)}
                      />
                    </Field>
                    <div
                      data-field="sellingPrice"
                      className={cn(
                        !canEditDetails &&
                          canEditPricing &&
                          "pointer-events-auto opacity-100",
                      )}
                    >
                      <Field label="Selling Price" required>
                        <MoneyInput
                          value={sellingPrice}
                          placeholder="0.00"
                          disabled={!canEditPricing}
                          onChange={(value) => {
                            setSellingPrice(sanitizeMoneyTyping(value));
                            if (errors.sellingPrice) {
                              setErrors((current) => ({
                                ...current,
                                sellingPrice: undefined,
                              }));
                            }
                          }}
                          invalid={Boolean(errors.sellingPrice)}
                        />
                      </Field>
                      <FieldError message={errors.sellingPrice} />
                    </div>
                  </div>
                  <div className="grid gap-3 sm:grid-cols-3">
                    <Field label="Final Margin">
                      <CalculatedValue
                        value={formatFinalMarginPercent(finalMargin)}
                      />
                    </Field>
                  </div>
                </>
              ) : null}

              {/* Case + Lbs / case */}
              {sourcePer === "Case" && caseBy === "Lbs / case" ? (
                <>
                  <div className="grid gap-3 sm:grid-cols-3">
                    <div data-field="caseWeightLbs">
                      <Field label="Total case weight (lbs)" required>
                        <Input
                          value={caseWeightLbs}
                          inputMode="decimal"
                          placeholder="0"
                          onChange={(event) => {
                            setCaseWeightLbs(
                              sanitizeMoneyTyping(event.target.value),
                            );
                            if (errors.caseWeightLbs) {
                              setErrors((current) => ({
                                ...current,
                                caseWeightLbs: undefined,
                              }));
                            }
                          }}
                          className={cn(
                            "w-full",
                            errors.caseWeightLbs && INVALID_BORDER,
                          )}
                        />
                      </Field>
                      <FieldError message={errors.caseWeightLbs} />
                    </div>
                    <div data-field="contents">
                      <Field label="Pieces per case" required>
                        <Input
                          value={contents}
                          inputMode="numeric"
                          placeholder="0"
                          onChange={(event) => {
                            setContents(event.target.value.replace(/\D/g, ""));
                            if (errors.contents) {
                              setErrors((current) => ({
                                ...current,
                                contents: undefined,
                              }));
                            }
                          }}
                          className={cn(
                            "w-full",
                            errors.contents && INVALID_BORDER,
                          )}
                        />
                      </Field>
                      <FieldError message={errors.contents} />
                    </div>
                  </div>
                  <div className="grid gap-3 sm:grid-cols-3">
                    <Field label="Cost per lb">
                      <CalculatedMoney
                        value={formatCalculatedMoney(pricing.costPerLb)}
                      />
                    </Field>
                    <Field label="Cost per piece">
                      <CalculatedMoney
                        value={formatCalculatedMoney(pricing.costPerPiece)}
                      />
                    </Field>
                    <Field label="40% Margin Suggested Price">
                      <CalculatedMoney
                        value={formatCalculatedMoney(pricing.suggestedPrice)}
                      />
                    </Field>
                  </div>
                  <div className="grid gap-3 sm:grid-cols-3">
                    <div
                      data-field="sellingPrice"
                      className={cn(
                        !canEditDetails &&
                          canEditPricing &&
                          "pointer-events-auto opacity-100",
                      )}
                    >
                      <Field label="Selling Price" required>
                        <MoneyInput
                          value={sellingPrice}
                          placeholder="0.00"
                          disabled={!canEditPricing}
                          onChange={(value) => {
                            setSellingPrice(sanitizeMoneyTyping(value));
                            if (errors.sellingPrice) {
                              setErrors((current) => ({
                                ...current,
                                sellingPrice: undefined,
                              }));
                            }
                          }}
                          invalid={Boolean(errors.sellingPrice)}
                        />
                      </Field>
                      <FieldError message={errors.sellingPrice} />
                    </div>
                    <Field label="Final Margin">
                      <CalculatedValue
                        value={formatFinalMarginPercent(finalMargin)}
                      />
                    </Field>
                  </div>
                </>
              ) : null}

              {/* Case + Units / case */}
              {sourcePer === "Case" && caseBy === "Units / case" ? (
                <>
                  <div className="grid gap-3 sm:grid-cols-3">
                    <div data-field="contents">
                      <Field label="Pieces per case" required>
                        <Input
                          value={contents}
                          inputMode="numeric"
                          placeholder="0"
                          onChange={(event) => {
                            setContents(event.target.value.replace(/\D/g, ""));
                            if (errors.contents) {
                              setErrors((current) => ({
                                ...current,
                                contents: undefined,
                              }));
                            }
                          }}
                          className={cn(
                            "w-full",
                            errors.contents && INVALID_BORDER,
                          )}
                        />
                      </Field>
                      <FieldError message={errors.contents} />
                    </div>
                  </div>
                  <div className="grid gap-3 sm:grid-cols-3">
                    <Field label="Cost per piece">
                      <CalculatedMoney
                        value={formatCalculatedMoney(pricing.costPerPiece)}
                      />
                    </Field>
                    <Field label="40% Margin Suggested Price">
                      <CalculatedMoney
                        value={formatCalculatedMoney(pricing.suggestedPrice)}
                      />
                    </Field>
                    <div
                      data-field="sellingPrice"
                      className={cn(
                        !canEditDetails &&
                          canEditPricing &&
                          "pointer-events-auto opacity-100",
                      )}
                    >
                      <Field label="Selling Price" required>
                        <MoneyInput
                          value={sellingPrice}
                          placeholder="0.00"
                          disabled={!canEditPricing}
                          onChange={(value) => {
                            setSellingPrice(sanitizeMoneyTyping(value));
                            if (errors.sellingPrice) {
                              setErrors((current) => ({
                                ...current,
                                sellingPrice: undefined,
                              }));
                            }
                          }}
                          invalid={Boolean(errors.sellingPrice)}
                        />
                      </Field>
                      <FieldError message={errors.sellingPrice} />
                    </div>
                  </div>
                  <div className="grid gap-3 sm:grid-cols-3">
                    <Field label="Final Margin">
                      <CalculatedValue
                        value={formatFinalMarginPercent(finalMargin)}
                      />
                    </Field>
                  </div>
                </>
              ) : null}

              <div className="grid gap-3 sm:grid-cols-3">
                <div data-field="merchandiseWeight">
                  <Field label="Merchandise unit" required>
                    <Input
                      value={merchandiseWeight}
                      maxLength={MERCHANDISE_WEIGHT_MAX}
                      placeholder="e.g. 8 oz"
                      aria-label="Merchandise unit"
                      onChange={(event) => {
                        setMerchandiseWeight(event.target.value);
                        if (errors.merchandiseWeight) {
                          setErrors((current) => ({
                            ...current,
                            merchandiseWeight: undefined,
                          }));
                        }
                      }}
                      className={cn(
                        "w-full",
                        errors.merchandiseWeight && INVALID_BORDER,
                      )}
                    />
                  </Field>
                  <FieldError message={errors.merchandiseWeight} />
                </div>
              </div>

              {formulaLines.length ? (
                <div className="space-y-0.5">
                  {formulaLines.map((line) => (
                    <p
                      key={line}
                      className="text-[11px] leading-[15px] text-[#8A8A8A]"
                    >
                      {line}
                    </p>
                  ))}
                </div>
              ) : null}
            </div>
          </section>
        </div>

        <div className="flex items-center justify-between gap-4 border-t border-[#00000014] px-6 py-4">
          {isEdit && onDelete ? (
            <button
              type="button"
              onClick={() => setConfirmDelete(true)}
              disabled={saving || deleting}
              className="cursor-pointer text-[13px] font-medium text-[#111118] underline disabled:cursor-not-allowed disabled:opacity-50"
            >
              Delete Item
            </button>
          ) : (
            <span />
          )}
          <div className="flex items-center gap-4">
            <Button variant="ghost" onClick={handleClose}>
              Cancel
            </Button>
            {canSave ? (
              <Button
                variant="dark"
                onClick={handleSave}
                disabled={deleting}
                loading={saving}
              >
                {isEdit ? "Save Item" : "Create Item"}
              </Button>
            ) : null}
          </div>
        </div>
      </div>

      <ConfirmDialog
        open={confirmDelete}
        title="Delete item"
        message={`Delete ${merchandisingName.trim() || name.trim() || "this item"}? It will also be removed from Products For Sale.`}
        confirmLabel="Delete"
        confirmVariant="danger"
        onClose={() => setConfirmDelete(false)}
        onConfirm={handleDelete}
      />

      <ManageSubcategoriesModal
        open={manageSubcategoriesOpen}
        category={category}
        selectedSubcategory={subcategory}
        onClose={() => setManageSubcategoriesOpen(false)}
        onSubcategoryChange={(value) => {
          setSubcategory(value);
          if (errors.subcategory) {
            setErrors((current) => ({
              ...current,
              subcategory: undefined,
            }));
          }
        }}
      />
    </div>
  );
}

function Field({
  label,
  required,
  children,
}: {
  label: string;
  required?: boolean;
  children: ReactNode;
}) {
  return (
    <div>
      <label className={cn(FIELD_LABEL, "mb-1.5 block")}>
        {label}
        {required ? <span className="text-danger"> *</span> : null}
      </label>
      {children}
    </div>
  );
}

/** Keep a single decimal point while typing monetary values. */
function sanitizeMoneyTyping(value: string) {
  const cleaned = value.replace(/[^0-9.]/g, "");
  const firstDot = cleaned.indexOf(".");
  if (firstDot === -1) return cleaned;
  return (
    cleaned.slice(0, firstDot + 1) +
    cleaned.slice(firstDot + 1).replace(/\./g, "")
  );
}

/** Gray calculated money — display only, never editable. */
function CalculatedMoney({ value }: { value: string }) {
  return (
    <div
      className={cn(READONLY_FIELD, "relative flex items-center pl-7")}
      aria-readonly="true"
    >
      <span className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-[13px] text-[#8A8A8A]">
        $
      </span>
      <span className="tabular-nums">{value}</span>
    </div>
  );
}

/** Gray calculated text (e.g. Final Margin %) — display only. */
function CalculatedValue({ value }: { value: string }) {
  return (
    <div
      className={cn(READONLY_FIELD, "flex items-center px-3.5")}
      aria-readonly="true"
    >
      <span className="tabular-nums">{value}</span>
    </div>
  );
}

function MoneyInput({
  value,
  onChange,
  placeholder,
  invalid = false,
  disabled = false,
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  invalid?: boolean;
  disabled?: boolean;
}) {
  return (
    <div className="relative">
      <span className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-[13px] text-[#8A8A8A]">
        $
      </span>
      <Input
        value={value}
        placeholder={placeholder}
        inputMode="decimal"
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
        className={cn("w-full pl-7", invalid && INVALID_BORDER)}
      />
    </div>
  );
}
