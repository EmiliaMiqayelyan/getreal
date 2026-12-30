import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";

import { ToastLayer } from "@/components/ui/ToastLayer";
import { registerToastHandler } from "@/lib/toastBridge";
import { cn } from "@/utils/cn";

export type ToastTone = "success" | "error" | "info";

type ToastItem = {
  id: number;
  message: string;
  tone: ToastTone;
};

type ToastContextValue = {
  showToast: (message: string, tone?: ToastTone) => void;
  showError: (message: string) => void;
  showSuccess: (message: string) => void;
};

const ToastContext = createContext<ToastContextValue | null>(null);

const TONE_CLASS: Record<ToastTone, string> = {
  success: "bg-[#242424] text-white",
  error: "bg-[#B42318] text-white",
  info: "bg-[#242424] text-white",
};

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const idRef = useRef(0);

  const showToast = useCallback((message: string, tone: ToastTone = "info") => {
    const trimmed = message.trim();
    if (!trimmed) return;

    const id = ++idRef.current;
    setToasts((current) => [
      ...current.slice(-3),
      { id, message: trimmed, tone },
    ]);
    window.setTimeout(
      () => {
        setToasts((current) => current.filter((toast) => toast.id !== id));
      },
      tone === "error" ? 4500 : 2800,
    );
  }, []);

  const showError = useCallback(
    (message: string) => showToast(message, "error"),
    [showToast],
  );
  const showSuccess = useCallback(
    (message: string) => showToast(message, "success"),
    [showToast],
  );

  useEffect(() => {
    registerToastHandler(showToast);
    return () => registerToastHandler(null);
  }, [showToast]);

  const value = useMemo<ToastContextValue>(
    () => ({
      showToast,
      showError,
      showSuccess,
    }),
    [showError, showSuccess, showToast],
  );

  return (
    <ToastContext.Provider value={value}>
      {children}
      <ToastLayer>
        {toasts.map((toast) => (
          <div
            key={toast.id}
            role={toast.tone === "error" ? "alert" : "status"}
            className={cn(
              "pointer-events-auto w-full rounded-[10px] px-4 py-2.5 text-[13px] font-medium shadow-lg",
              TONE_CLASS[toast.tone],
            )}
          >
            {toast.message}
          </div>
        ))}
      </ToastLayer>
    </ToastContext.Provider>
  );
}

export function useToast(): ToastContextValue {
  const context = useContext(ToastContext);
  if (!context) {
    throw new Error("useToast must be used within ToastProvider");
  }
  return context;
}
