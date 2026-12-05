import { lazy, Suspense, useState, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { api, ApiError } from "./api";
import type { User } from "./types";
import { Notices, Brand, Button, Field, useTask } from "./ui";
import { ShieldCheck, ArrowRight, LoaderCircle } from "lucide-react";
import Workspace from "./workspace";
import Management from "./management";
import "./styles.css";

const PixelRegistration = lazy(() => import("./pixel-registration"));

function Login({ onLogin }: { onLogin: (user: User) => void }) {
  const [setup, setSetup] = useState<boolean | null>(null);
  const [error, setError] = useState("");
  const { busy, run } = useTask();
  useEffect(() => {
    api<{ setupRequired: boolean }>("/auth/status")
      .then((data) => setSetup(data.setupRequired))
      .catch((error) => setError(error.message));
  }, []);
  return (
    <main className="grid min-h-dvh place-items-center bg-[radial-gradient(ellipse_at_top,#25324b_0%,#101521_65%)] p-6">
      <div className="w-full max-w-md">
        <div className="mb-10 flex justify-center">
          <Brand />
        </div>
        <section className="panel shadow-2xl !p-8">
          <div className="mb-5 grid size-12 place-items-center rounded-2xl border border-amber-300/20 bg-amber-300/5 text-amber-300">
            <ShieldCheck size={23} />
          </div>
          <h1 className="text-2xl font-semibold tracking-tight">
            {setup ? "สร้างผู้ดูแลคนแรก" : "ยินดีต้อนรับกลับ"}
          </h1>
          <p className="mb-7 mt-2 text-sm leading-relaxed text-slate-400">
            {setup
              ? "ตั้งค่าบัญชีเพื่อเริ่มจัดที่นั่งร่วมกับทีม แล้วเพิ่มสมาชิกได้ในหน้าจัดการผู้ใช้"
              : "เข้าสู่พื้นที่จัดที่นั่งร่วมกัน ทุกการแก้ไขบันทึกประวัติและย้อนคืนได้"}
          </p>
          <form
            className="space-y-4"
            onSubmit={(event) => {
              event.preventDefault();
              setError("");
              const data = Object.fromEntries(
                new FormData(event.currentTarget),
              );
              run(async () => {
                if (setup && data.password !== data.confirmation) {
                  setError("รหัสผ่านทั้งสองช่องไม่ตรงกัน");
                  return;
                }
                try {
                  const result = await api<{ user: User }>(
                    setup ? "/auth/setup" : "/auth/login",
                    data,
                  );
                  if (location.pathname === "/login")
                    history.replaceState({}, "", "/");
                  onLogin(result.user);
                } catch (error) {
                  setError(
                    error instanceof Error ? error.message : "เข้าสู่ระบบไม่สำเร็จ",
                  );
                }
              });
            }}
          >
            {setup && (
              <Field label="ชื่อที่แสดง">
                <input
                  name="display_name"
                  required
                  maxLength={100}
                  autoComplete="name"
                  placeholder="ชื่อของคุณ"
                />
              </Field>
            )}
            <Field label="ชื่อบัญชี">
              <input
                name="username"
                autoComplete="username"
                required
                minLength={3}
                maxLength={64}
                pattern="[a-zA-Z0-9_.\-]{3,64}"
                placeholder="seat.admin"
                autoFocus
              />
            </Field>
            <Field label="รหัสผ่าน">
              <input
                name="password"
                type="password"
                autoComplete={setup ? "new-password" : "current-password"}
                required
                minLength={setup ? 10 : 1}
                maxLength={128}
              />
            </Field>
            {setup && (
              <Field label="ยืนยันรหัสผ่าน">
                <input
                  name="confirmation"
                  type="password"
                  autoComplete="new-password"
                  required
                  minLength={10}
                  maxLength={128}
                />
              </Field>
            )}
            {error && (
              <p className="text-sm text-rose-300" role="alert">
                {error}
              </p>
            )}
            <Button
              type="submit"
              variant="primary"
              busy={busy}
              disabled={setup === null}
              className="mt-2 w-full !py-3 !text-sm"
            >
              {setup ? "สร้างบัญชีและเริ่มใช้งาน" : "เข้าสู่ระบบ"}
              <ArrowRight size={17} />
            </Button>
          </form>
        </section>
        <p className="mt-6 text-center text-xs text-slate-500">
          พื้นที่เตรียมงานของทีม · Publish เมื่อพร้อม
        </p>
      </div>
    </main>
  );
}
function App() {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  useEffect(() => {
    api<{ user: User }>("/auth/me")
      .then((data) => setUser(data.user))
      .catch((error) => {
        if (!(error instanceof ApiError && error.status === 401))
          setError(error.message);
      })
      .finally(() => setLoading(false));
  }, []);
  if (loading)
    return (
      <div className="grid min-h-dvh place-items-center">
        <LoaderCircle className="animate-spin text-amber-300" />
      </div>
    );
  if (error)
    return (
      <div className="panel m-10" role="alert">
        {error}
        <Button onClick={() => location.reload()}>ลองใหม่</Button>
      </div>
    );
  if (!user) return <Login onLogin={setUser} />;
  const logout = async () => {
    await api("/auth/logout", {});
    setUser(null);
    history.replaceState({}, "", "/login");
  };
  if (location.pathname === "/registration") {
    return (
      <Suspense
        fallback={
          <p className="p-6" role="status">
            กำลังเปิดหน้าติดตาม Pixel
          </p>
        }
      >
        <PixelRegistration
          initialTag={new URLSearchParams(location.search).get("tag") ?? ""}
        />
      </Suspense>
    );
  }
  return location.pathname.startsWith("/account") ? (
    <Management user={user} onLogout={logout} />
  ) : (
    <Workspace user={user} onLogout={logout} />
  );
}
createRoot(document.getElementById("root")!).render(
  <Notices>
    <App />
  </Notices>,
);
