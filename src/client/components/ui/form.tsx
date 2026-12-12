import { forwardRef, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from "react";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";

const control =
  "w-full rounded border border-line bg-white px-2.5 text-sm text-ink placeholder:text-muted/70 focus:border-info focus:outline-none focus:ring-1 focus:ring-info aria-[invalid=true]:border-danger aria-[invalid=true]:ring-danger";

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(({ className, ...p }, ref) => (
  <input ref={ref} className={cn(control, "h-8", className)} {...p} />
));
Input.displayName = "Input";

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
