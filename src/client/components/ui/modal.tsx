import * as Dialog from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import type { ReactNode } from "react";

/** Modal form container: header, scrolling body, footer with actions. Full-screen on phones. */
export function Modal({
  open,
  onOpenChange,
  title,
  children,
  footer,
  hideClose,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  children: ReactNode;
  footer?: ReactNode;
  /** For steps that must be completed (e.g. a forced password change). */
  hideClose?: boolean;
}) {
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-ink/50" />
        <Dialog.Content
          onEscapeKeyDown={(e) => hideClose && e.preventDefault()}
          onPointerDownOutside={(e) => hideClose && e.preventDefault()}
          aria-describedby={undefined}
          className="fixed inset-0 z-50 flex flex-col bg-card shadow-[var(--shadow-pop)] sm:inset-auto sm:start-1/2 sm:top-[8vh] sm:max-h-[84vh] sm:w-[min(52rem,calc(100vw-2rem))] sm:-translate-x-1/2 sm:rounded-[var(--radius-card)] rtl:sm:translate-x-1/2"
        >
          <div className="flex items-center border-b border-line px-5 py-3">
            <Dialog.Title className="flex-1 text-center text-lg font-semibold">{title}</Dialog.Title>
            {!hideClose && (
              <Dialog.Close className="rounded p-1 text-muted hover:bg-black/5" aria-label="Close">
                <X className="size-5" />
              </Dialog.Close>
            )}
          </div>
          <div className="flex-1 overflow-y-auto px-5 py-4">{children}</div>
          {footer && <div className="flex justify-end gap-2 border-t border-line bg-canvas px-5 py-3">{footer}</div>}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
