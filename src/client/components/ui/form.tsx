import { formatAppDate } from "@shared/format";
import { forwardRef, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from "react";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";

export const control =
  "w-full rounded border border-line bg-white px-2.5 text-sm text-ink placeholder:text-muted/70 focus:border-info focus:outline-none focus:ring-1 focus:ring-info aria-[invalid=true]:border-danger aria-[invalid=true]:ring-danger";

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(({ className, ...p }, ref) =>
  p.type === "date" ? <DateInput ref={ref} className={className} {...p} /> : <input ref={ref} className={cn(control, "h-8", className)} {...p} />,
);
Input.displayName = "Input";

/**
 * Dad #1132: every date field reads "13 Dec 2026", whatever the computer's language. The browser's own date input sits
 * invisible on top, so a click opens its calendar and the value stays yyyy-mm-dd for the code.
 */
const DateInput = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(({ className, value, onClick, ...p }, ref) => (
  <div className={cn("relative", className)}>
    <input
      ref={ref}
      value={value}
      {...p}
      className="peer absolute inset-0 z-10 h-full w-full cursor-pointer opacity-0 disabled:cursor-default"
      onClick={(e) => {
        try {
          e.currentTarget.showPicker?.();
        } catch {
          // Older browsers: the field still takes typing.
        }
        onClick?.(e);
      }}
    />
    <div
      aria-hidden
      className={cn(
        control,
        "flex h-8 items-center peer-focus:border-info peer-focus:ring-1 peer-focus:ring-info peer-disabled:bg-canvas peer-disabled:text-muted peer-aria-[invalid=true]:border-danger",
      )}
    >
      {formatAppDate(String(value ?? "")) || <span className="text-muted/70">dd Mmm yyyy</span>}
    </div>
  </div>
));
DateInput.displayName = "DateInput";

export const Select = forwardRef<HTMLSelectElement, SelectHTMLAttributes<HTMLSelectElement>>(({ className, ...p }, ref) => (
  <select ref={ref} className={cn(control, "h-8 pe-7", className)} {...p} />
));
Select.displayName = "Select";

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement>>(({ className, ...p }, ref) => (
  <textarea ref={ref} className={cn(control, "min-h-20 py-1.5", className)} {...p} />
));
Textarea.displayName = "Textarea";

/** Label + control + inline error. Use inside <FormGrid> for the two-column layout (SPEC §3). */
export function Field({
  label,
  htmlFor,
  required,
  error,
  hint,
  wide,
  children,
}: {
  label: string;
  htmlFor: string;
  required?: boolean;
  error?: string;
  hint?: string;
  wide?: boolean;
  children: ReactNode;
}) {
  return (
    <div className={cn("flex flex-col gap-1", wide && "sm:col-span-2")} data-wide={wide || undefined}>
      <label htmlFor={htmlFor} className="text-xs font-medium text-ink-2">
        {required && (
          <abbr title={t("form.required")} className="me-0.5 text-danger no-underline">
            *
          </abbr>
        )}
        {label}
      </label>
      {children}
      {error ? (
        <p role="alert" className="text-xs text-danger">
          {error}
        </p>
      ) : hint ? (
        <p className="text-xs text-muted">{hint}</p>
      ) : null}
    </div>
  );
}

export function FormGrid({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn("grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-2", className)}>{children}</div>;
}

/** Section title inside long forms. */
export function FormSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <fieldset className="space-y-3">
      <legend className="mb-2 w-full rounded bg-canvas px-2 py-1 text-sm font-semibold">{title}</legend>
      {children}
    </fieldset>
  );
}
