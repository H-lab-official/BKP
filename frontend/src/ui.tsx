import {
  createContext,
  useContext,
  useState,
  useEffect,
  useRef,
  type ReactNode,
  type ButtonHTMLAttributes,
} from "react";
import {
  X,
  LoaderCircle,
  CheckCircle2,
  AlertCircle,
  Armchair,
} from "lucide-react";
type Notice = (message: string, error?: boolean) => void;
const NoticeContext = createContext<Notice>(() => {});
export const useNotice = () => useContext(NoticeContext);
export function Notices({ children }: { children: ReactNode }) {
  const [notice, setNotice] = useState<{
    message: string;
    error: boolean;
  } | null>(null);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), 7000);
    return () => clearTimeout(timer);
  }, [notice]);
  return (
    <NoticeContext.Provider
      value={(message, error = false) => setNotice({ message, error })}
    >
      {children}
      {notice && (
        <div
          role="status"
          className={`fixed bottom-6 left-1/2 z-100 flex w-max max-w-[90vw] -translate-x-1/2 items-center gap-3 rounded-xl border px-5 py-4 shadow-2xl ${notice.error ? "border-rose-500/40 bg-rose-950" : "border-emerald-500/40 bg-emerald-950"}`}
        >
          {notice.error ? (
            <AlertCircle size={19} />
          ) : (
            <CheckCircle2 size={19} />
          )}
          <span>{notice.message}</span>
          <button aria-label="ปิดแจ้งเตือน" onClick={() => setNotice(null)}>
            <X size={17} />
          </button>
        </div>
      )}
    </NoticeContext.Provider>
  );
}
export function Button({
  children,
  variant = "default",
  busy = false,
  className = "",
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "default" | "primary" | "danger" | "ghost";
  busy?: boolean;
}) {
  return (
    <button
      {...props}
      disabled={props.disabled || busy}
      className={`btn btn-${variant} ${className}`}
    >
      {busy ? <LoaderCircle size={16} className="animate-spin" /> : null}
      {children}
    </button>
  );
}
export function Field({
  label,
  children,
  hint,
}: {
  label: string;
  children: ReactNode;
  hint?: string;
}) {
  return (
    <label className="flex min-w-0 flex-col gap-1.5 text-xs text-slate-400">
      <span>{label}</span>
      {children}
      {hint && <span className="text-[11px] text-slate-500">{hint}</span>}
    </label>
  );
}
export function Modal({
  title,
  children,
  onClose,
  wide = false,
}: {
  title: string;
  children: ReactNode;
  onClose: () => void;
  wide?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    ref.current?.showModal();
    return () => ref.current?.close();
  }, []);
  return (
    <dialog
      ref={ref}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      className={`modal ${wide ? "max-w-5xl" : "max-w-xl"}`}
    >
      <header className="mb-5 flex items-center justify-between gap-4">
        <h2 className="text-lg font-semibold">{title}</h2>
        <Button aria-label="ปิด" variant="ghost" onClick={onClose}>
          <X size={18} />
        </Button>
      </header>
      {children}
    </dialog>
  );
}
export function Brand({ compact = false }: { compact?: boolean }) {
  return (
    <a href="/" className="flex shrink-0 items-center gap-2.5">
      <span className="grid size-9 place-items-center rounded-xl bg-amber-300 text-slate-950">
        <Armchair size={21} />
      </span>
      {!compact && (
        <span className="text-[17px] font-bold tracking-tight">
          Seat<span className="text-amber-300"> Collab</span>
        </span>
      )}
    </a>
  );
}
export function Empty({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-40 items-center justify-center p-8 text-center text-sm text-slate-500">
      {children}
    </div>
  );
}
export function useTask() {
  const [busy, setBusy] = useState(false);
  const notify = useNotice();
  const run = async (fn: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    try {
      await fn();
    } catch (error) {
      notify(error instanceof Error ? error.message : "เกิดข้อผิดพลาด", true);
    } finally {
      setBusy(false);
    }
  };
  return { busy, run };
}
