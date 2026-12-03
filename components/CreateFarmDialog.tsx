"use client";

import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type MouseEvent,
} from "react";
import { ChevronDown, LoaderCircle, Plus, X } from "lucide-react";
import {
  EMPTY_FARM_FORM_VALUES,
  toCreateFarmInput,
  validateFarmForm,
} from "@/lib/farm-form";
import { KNOWN_CATEGORY_KEYS, categoryEmoji } from "@/lib/categories";
import { PRODUCTS_BY_GROUP, productSlug } from "@/lib/products";
import { taxonomyCategoryLabel, taxonomyProductLabel } from "@/lib/taxonomy";
import { SWISS_CANTONS } from "@/lib/farms";
import { useLanguage } from "@/components/i18n/LanguageProvider";
import { useFocusTrap } from "@/components/ui/useFocusTrap";
import { useFarmTaxonomy } from "@/components/taxonomy/useFarmTaxonomy";
import type { FarmFormErrors, FarmFormValues } from "@/types/farm";

interface CreateFarmDialogProps {
  open: boolean;
  onClose: () => void;
  onSuccess: () => void;
}

const fieldClassName =
  "mt-2 w-full rounded-field border border-transparent bg-tone px-4 py-3 text-sm font-medium text-ink transition duration-300 placeholder:font-normal placeholder:text-ink/70 focus:border-pine/50 focus:bg-cloud focus:ring-4 focus:ring-pine/10";

const labelClassName =
  "text-xs font-bold uppercase tracking-[0.08em] text-ink/60";

const FIELD_FOCUS_ORDER: (keyof FarmFormValues)[] = [
  "name",
  "address",
  "canton",
  "latitude",
  "longitude",
  "categories",
];

export default function CreateFarmDialog({
  open,
  onClose,
  onSuccess,
}: CreateFarmDialogProps) {
  const { locale, t } = useLanguage();
  const taxonomy = useFarmTaxonomy({ enabled: open, locale });
  const [values, setValues] = useState<FarmFormValues>(EMPTY_FARM_FORM_VALUES);
  const [errors, setErrors] = useState<FarmFormErrors>({});
  const [serverError, setServerError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [expandedGroup, setExpandedGroup] = useState<string | null>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  // One idempotency key per logical submission: an identical retry after an
  // unknown outcome (timeout, network error, 409) reuses it so the backend can
  // de-duplicate. Editing the form, or a definite failure, mints a new key.
  const submissionRef = useRef<{ payload: string; key?: string } | null>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  useFocusTrap(dialogRef, open);

  useEffect(() => {
    if (!open) {
      return undefined;
    }

    const previousOverflow = document.body.style.overflow;
    const previouslyFocused =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    document.body.style.overflow = "hidden";
    // Slide the mobile tab bar out of the way so it doesn't cover the dialog's
    // own controls (same mechanism as FarmDetailSheet).
    document.body.classList.add("sheet-open");

    // WebKit ignores a focus() issued before the newly-opened dialog has
    // painted. The next frame is late enough for Safari while remaining
    // imperceptible in Chromium/Firefox.
    const focusFrame = requestAnimationFrame(() =>
      closeButtonRef.current?.focus(),
    );

    return () => {
      cancelAnimationFrame(focusFrame);
      document.body.style.overflow = previousOverflow;
      document.body.classList.remove("sheet-open");
      // WebKit can discard a synchronous focus restore while the dialog's
      // unmount is still committing. Run just after the commit so the opener
      // is reliably focusable again across Safari and Chromium.
      queueMicrotask(() => previouslyFocused?.focus());
    };
  }, [open]);

  useEffect(() => {
    if (!open) {
      return undefined;
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !isSubmitting) {
        onClose();
      }
    };

    window.addEventListener("keydown", handleKeyDown);

    return () => {
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [isSubmitting, onClose, open]);

  if (!open) {
    return null;
  }

  const clearFieldError = (field: keyof FarmFormValues) => {
    setErrors((currentErrors) => {
      const nextErrors = { ...currentErrors };
      delete nextErrors[field];
      return nextErrors;
    });
    setServerError(null);
  };

  const setFieldValue = (
    field: Exclude<keyof FarmFormValues, "categories" | "products">,
    value: string,
  ) => {
    setValues((currentValues) => ({
      ...currentValues,
      [field]: value,
    }));
    clearFieldError(field);
  };

  const toggleProduct = (key: string) => {
    const slug = productSlug(key);
    setValues((currentValues) => ({
      ...currentValues,
      products: currentValues.products.includes(slug)
        ? currentValues.products.filter((value) => value !== slug)
        : [...currentValues.products, slug],
    }));
    clearFieldError("categories");
  };

  const resetForm = () => {
    setValues(EMPTY_FARM_FORM_VALUES);
    setErrors({});
    setServerError(null);
  };

  const handleBackdropClick = (event: MouseEvent<HTMLDivElement>) => {
    if (event.target === event.currentTarget && !isSubmitting) {
      onClose();
    }
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    const nextErrors = validateFarmForm(values);
    if (Object.keys(nextErrors).length > 0) {
      setErrors(nextErrors);
      requestAnimationFrame(() => {
        const firstInvalid = FIELD_FOCUS_ORDER.find(
          (field) => nextErrors[field],
        );
        const selector =
          firstInvalid === "categories"
            ? "[data-category-toggle]"
            : firstInvalid
              ? `[name="${firstInvalid}"]`
              : null;
        if (selector) {
          dialogRef.current
            ?.querySelector<HTMLElement>(selector)
            ?.focus({ preventScroll: false });
        }
      });
      return;
    }

    setIsSubmitting(true);
    setServerError(null);

    try {
      const input = toCreateFarmInput(values);
      const payloadSignature = JSON.stringify(input);
      if (submissionRef.current?.payload !== payloadSignature) {
        submissionRef.current = {
          payload: payloadSignature,
          // randomUUID needs a secure context; without it the server mints one.
          key: globalThis.crypto?.randomUUID?.(),
        };
      }
      const idempotencyKey = submissionRef.current.key;

      let response: Response;
      try {
        response = await fetch("/api/farms", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify(
            idempotencyKey
              ? { ...input, idempotency_key: idempotencyKey }
              : input,
          ),
        });
      } catch {
        // The connection dropped: the request may or may not have reached the
        // backend, the same unknown outcome as a timeout (and the key is kept
        // for the same reason). Never show the browser's raw error text.
        throw new Error(t("create_timeout"));
      }

      const payload = (await response.json().catch(() => null)) as {
        error?: string;
      } | null;

      // 504: the request timed out. 409: the backend already holds this key
      // with no saved response, i.e. an earlier timed-out attempt is still
      // being processed (or died mid-way; the placeholder then expires after
      // ~10 minutes). Either way the outcome is unknown, so keep the key and
      // say so rather than relaying the backend's internal 409 text.
      if (response.status === 504 || response.status === 409) {
        throw new Error(t("create_timeout"));
      }
      if (!response.ok) {
        // A definite failure: the backend rolled the create back, so the next
        // attempt must not reuse this key (it could replay into a 409).
        submissionRef.current = null;
        throw new Error(payload?.error ?? t("create_error"));
      }

      submissionRef.current = null;
      resetForm();
      onSuccess();
    } catch (error) {
      setServerError(
        error instanceof Error ? error.message : t("create_error"),
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div
      className="qs-backdrop fixed inset-0 z-50 flex items-center justify-center bg-black/50 px-4 py-6 backdrop-blur-md"
      onClick={handleBackdropClick}
      role="presentation"
    >
      <div
        aria-labelledby="create-farm-heading"
        aria-modal="true"
        className="glass glass-card qs-sheet max-h-[90dvh] w-full max-w-2xl overflow-y-auto rounded-panel shadow-elev-3"
        ref={dialogRef}
        role="dialog"
      >
        <div className="flex items-start justify-between gap-4 px-6 pt-6 sm:px-8 sm:pt-8">
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.12em] text-pine">
              {t("create_eyebrow")}
            </p>
            <h2
              className="mt-2.5 text-4xl font-extrabold leading-[0.95] tracking-[-0.04em] text-ink"
              id="create-farm-heading"
            >
              {t("cta_addFarm")}
            </h2>
            <p className="mt-3 max-w-md text-sm leading-6 text-ink/60">
              {t("create_subtitle")}
            </p>
          </div>

          <button
            aria-label={t("create_close_aria")}
            className="grid h-10 w-10 shrink-0 place-items-center rounded-chip bg-tone text-ink/70 transition hover:bg-ink hover:text-cloud focus-visible:ring-2 focus-visible:ring-ink/20 disabled:cursor-not-allowed disabled:opacity-50"
            disabled={isSubmitting}
            onClick={onClose}
            ref={closeButtonRef}
            type="button"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form
          className="px-6 pb-7 pt-6 sm:px-8 sm:pb-8"
          onSubmit={handleSubmit}
        >
          <div className="grid gap-5 md:grid-cols-2">
            <label className="block">
              <span className={labelClassName}>{t("create_name_label")}</span>
              <input
                aria-describedby={errors.name ? "create-name-error" : undefined}
                aria-invalid={Boolean(errors.name)}
                aria-label={t("create_name_label")}
                className={fieldClassName}
                name="name"
                onChange={(event) => setFieldValue("name", event.target.value)}
                placeholder="Hofladen Binzenhof"
                value={values.name}
              />
              {errors.name ? (
                <p
                  className="mt-2 text-sm text-rose-600"
                  id="create-name-error"
                  role="alert"
                >
                  {t(errors.name)}
                </p>
              ) : null}
            </label>

            <label className="block">
              <span className={labelClassName}>
                {t("create_address_label")}
              </span>
              <input
                aria-describedby={
                  errors.address ? "create-address-error" : undefined
                }
                aria-invalid={Boolean(errors.address)}
                aria-label={t("create_address_label")}
                className={fieldClassName}
                name="address"
                onChange={(event) =>
                  setFieldValue("address", event.target.value)
                }
                placeholder="Landhausweg 19, 5000 Aarau"
                value={values.address}
              />
              {errors.address ? (
                <p
                  className="mt-2 text-sm text-rose-600"
                  id="create-address-error"
                  role="alert"
                >
                  {t(errors.address)}
                </p>
              ) : null}
            </label>

            <label className="block">
              <span className={labelClassName}>{t("create_canton_label")}</span>
              <select
                aria-describedby={
                  errors.canton ? "create-canton-error" : undefined
                }
                aria-invalid={Boolean(errors.canton)}
                aria-label={t("create_canton_label")}
                className={fieldClassName}
                name="canton"
                onChange={(event) =>
                  setFieldValue("canton", event.target.value)
                }
                value={values.canton}
              >
                <option value="">{t("create_canton_placeholder")}</option>
                {SWISS_CANTONS.map((canton) => (
                  <option key={canton.code} value={canton.code}>
                    {canton.code} · {canton.name}
                  </option>
                ))}
              </select>
              {errors.canton ? (
                <p
                  className="mt-2 text-sm text-rose-600"
                  id="create-canton-error"
                  role="alert"
                >
                  {t(errors.canton)}
                </p>
              ) : null}
            </label>

            <div className="grid gap-5 sm:grid-cols-2">
              <label className="block">
                <span className={labelClassName}>
                  {t("create_latitude_label")}
                </span>
                <input
                  aria-describedby={
                    errors.latitude ? "create-latitude-error" : undefined
                  }
                  aria-invalid={Boolean(errors.latitude)}
                  aria-label={t("create_latitude_label")}
                  className={fieldClassName}
                  inputMode="decimal"
                  name="latitude"
                  onChange={(event) =>
                    setFieldValue("latitude", event.target.value)
                  }
                  placeholder="47.3925"
                  value={values.latitude}
                />
                {errors.latitude ? (
                  <p
                    className="mt-2 text-sm text-rose-600"
                    id="create-latitude-error"
                    role="alert"
                  >
                    {t(errors.latitude)}
                  </p>
                ) : null}
              </label>

              <label className="block">
                <span className={labelClassName}>
                  {t("create_longitude_label")}
                </span>
                <input
                  aria-describedby={
                    errors.longitude ? "create-longitude-error" : undefined
                  }
                  aria-invalid={Boolean(errors.longitude)}
                  aria-label={t("create_longitude_label")}
                  className={fieldClassName}
                  inputMode="decimal"
                  name="longitude"
                  onChange={(event) =>
                    setFieldValue("longitude", event.target.value)
                  }
                  placeholder="8.0457"
                  value={values.longitude}
                />
                {errors.longitude ? (
                  <p
                    className="mt-2 text-sm text-rose-600"
                    id="create-longitude-error"
                    role="alert"
                  >
                    {t(errors.longitude)}
                  </p>
                ) : null}
              </label>
            </div>
          </div>

          <fieldset
            aria-describedby={
              errors.categories ? "create-categories-error" : undefined
            }
            aria-invalid={Boolean(errors.categories)}
            className="mt-5 block"
          >
            <legend className={labelClassName}>
              {t("create_categories_label")}
            </legend>
            <p className="mt-2 text-sm text-ink/60">
              {t("create_categories_hint")}
            </p>
            <div className="mt-3 space-y-2">
              {KNOWN_CATEGORY_KEYS.map((group) => {
                const products = PRODUCTS_BY_GROUP[group] ?? [];
                const selectedCount = products.filter((product) =>
                  values.products.includes(productSlug(product)),
                ).length;
                const isExpanded = expandedGroup === group;

                return (
                  <div
                    className="overflow-hidden rounded-field border border-line"
                    key={group}
                  >
                    <button
                      aria-expanded={isExpanded}
                      className="flex w-full items-center gap-2.5 px-4 py-3 text-left transition hover:bg-tone/50"
                      data-category-toggle
                      onClick={() =>
                        setExpandedGroup(isExpanded ? null : group)
                      }
                      type="button"
                    >
                      <span aria-hidden="true">{categoryEmoji(group)}</span>
                      <span className="text-sm font-semibold text-ink">
                        {taxonomyCategoryLabel(taxonomy, group, locale)}
                      </span>
                      {selectedCount > 0 ? (
                        <span className="rounded-chip bg-pine/10 px-2 py-0.5 text-xs font-bold text-pine">
                          {selectedCount}
                        </span>
                      ) : null}
                      <ChevronDown
                        className={`ml-auto h-4 w-4 text-ink/60 transition-transform duration-200 ${
                          isExpanded ? "rotate-180" : ""
                        }`}
                      />
                    </button>
                    {isExpanded ? (
                      <div className="flex flex-wrap gap-1.5 border-t border-line px-4 py-3">
                        {products.map((product) => {
                          const isSelected = values.products.includes(
                            productSlug(product),
                          );
                          return (
                            <button
                              aria-pressed={isSelected}
                              className={`rounded-chip border px-3 py-1.5 text-sm font-semibold transition-all duration-200 active:scale-[0.97] focus-visible:ring-2 focus-visible:ring-ink/20 ${
                                isSelected
                                  ? "border-ink bg-ink text-cloud"
                                  : "border-line bg-cloud text-ink/70 hover:border-ink/30 hover:text-ink"
                              }`}
                              key={product}
                              onClick={() => toggleProduct(product)}
                              type="button"
                            >
                              {taxonomyProductLabel(taxonomy, product, locale)}
                            </button>
                          );
                        })}
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
            {errors.categories ? (
              <p
                className="mt-2 text-sm text-rose-600"
                id="create-categories-error"
                role="alert"
              >
                {t(errors.categories)}
              </p>
            ) : null}
          </fieldset>

          {serverError ? (
            <div
              className="mt-5 rounded-field border border-rose-200 bg-rose-50 px-4 py-3 text-sm leading-6 text-rose-700"
              role="alert"
            >
              {serverError}
            </div>
          ) : null}

          <div className="mt-7 flex flex-col gap-3 border-t border-line pt-6 sm:flex-row sm:justify-end">
            <button
              className="rounded-chip border border-line bg-cloud px-6 py-3.5 text-sm font-semibold text-ink/75 transition hover:border-ink/25 hover:text-ink focus-visible:ring-2 focus-visible:ring-ink/20 disabled:cursor-not-allowed disabled:opacity-50"
              disabled={isSubmitting}
              onClick={onClose}
              type="button"
            >
              {t("create_close")}
            </button>
            <button
              className="inline-flex items-center justify-center gap-2 rounded-chip bg-ink px-7 py-3.5 text-sm font-bold text-cloud shadow-elev-3 transition-all duration-300 hover:-translate-y-0.5 active:translate-y-0 active:scale-[0.98] focus-visible:ring-2 focus-visible:ring-ink/30 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50"
              disabled={isSubmitting}
              type="submit"
            >
              {isSubmitting ? (
                <>
                  <LoaderCircle className="h-4 w-4 animate-spin" />
                  {t("create_saving")}
                </>
              ) : (
                <>
                  <Plus className="h-4 w-4" />
                  {t("create_submit")}
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
