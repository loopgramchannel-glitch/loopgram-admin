import type React from "react";
import { STATIC_SITE } from "@/lib/env";
// Single Firebase auth listener for the app. Role comes ONLY from the server (whoami verifies the ID token).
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
import type { Auth, User } from "firebase/auth";
import { useRouterState } from "@tanstack/react-router";
import {
  getPublicConfig,
  whoami,
  studioLogout,
  type SiteSettingsT,
} from "@/lib/studio.functions";
import type { Role } from "@/lib/auth";
import { markOwner } from "@/lib/ad-config";

type AuthState = {
  ready: boolean;
  user: { uid: string; email: string | null } | null;
  role: Role | null;
  settings: SiteSettingsT | null;
  getToken: (force?: boolean) => Promise<string | null>;
  signIn: (email: string, password: string) => Promise<Role>;
  signUp: (email: string, password: string) => Promise<Role>;
  resetPassword: (email: string) => Promise<void>;
  signOut: () => Promise<void>;
};

// Kept on globalThis so a hot reload of this file reuses the same context
// instead of creating a new one the already-mounted provider doesn't fill.
const g = globalThis as { __lgAuthCtx?: React.Context<AuthState | null> };
const Ctx = (g.__lgAuthCtx ??= createContext<AuthState | null>(null));

/** Pages where an account matters. Everywhere else a visitor loads no sign-in code and calls no server. */
const ACCOUNT_PATHS = /^\/(login|studio|settings|admin)\/?$/;

let authPromise: Promise<Auth> | null = null;
function getAuthLazy(): Promise<Auth> {
  authPromise ??= (async () => {
    const [{ initializeApp, getApps }, { getAuth }, cfg] = await Promise.all([
      import("firebase/app"),
      import("firebase/auth"),
      getPublicConfig(),
    ]);
    const { pickAuthDomain } = await import("@/lib/auth-domain");
    const authDomain = pickAuthDomain(
      typeof window === "undefined" ? null : window.location.host,
      cfg.firebase.authDomain,
    );
    const app = getApps()[0] ?? initializeApp({ ...cfg.firebase, authDomain });
    return getAuth(app);
  })();
  return authPromise;
}

async function verifiedRole(u: User, force = false): Promise<Role | null> {
  const r = await whoami({ data: { token: await u.getIdToken(force) } });
  return r.ok ? r.role : null;
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  const [user, setUser] = useState<AuthState["user"]>(null);
  const [role, setRole] = useState<Role | null>(null);
  const [settings, setSettings] = useState<SiteSettingsT | null>(null);
  const current = useRef<User | null>(null);
  const path = useRouterState({ select: (r) => r.location.pathname });
  const onAccountPage = !STATIC_SITE && ACCOUNT_PATHS.test(path);
  const [started, setStarted] = useState(false);
  // Sign-in starts on the first account page and then stays on for the rest of the visit.
  const active = started || onAccountPage;
  useEffect(() => {
    if (onAccountPage) setStarted(true);
  }, [onAccountPage]);

  useEffect(() => {
    if (!active) return;
    let unsub = () => {};
    let alive = true;
    getPublicConfig()
      .then((c) => alive && setSettings(c.settings))
      .catch(() => {});
    getAuthLazy()
      .then(async (auth) => {
        const { onIdTokenChanged } = await import("firebase/auth");
        unsub = onIdTokenChanged(auth, async (u) => {
          current.current = u;
          if (!u) {
            markOwner(false);
            if (alive) {
              setUser(null);
              setRole(null);
              setReady(true);
            }
            return;
          }
          const r = await verifiedRole(u).catch(() => null);
          // Only the server-confirmed owner account switches ads off in this browser.
          if (r) markOwner(r === "owner");
          if (!alive) return;
          setUser({ uid: u.uid, email: u.email });
          setRole(r ?? "user");
          setReady(true);
        });
      })
      .catch(() => alive && setReady(true));
    return () => {
      alive = false;
      unsub();
    };
  }, [active]);

  const getToken = useCallback(
    async (force = false) => (current.current ? current.current.getIdToken(force) : null),
    [],
  );

  const signIn = useCallback(async (email: string, password: string) => {
    const auth = await getAuthLazy();
    const { signInWithEmailAndPassword } = await import("firebase/auth");
    const cred = await signInWithEmailAndPassword(auth, email.trim(), password);
    const r = (await verifiedRole(cred.user, true)) ?? "user";
    setUser({ uid: cred.user.uid, email: cred.user.email });
    setRole(r);
    return r;
  }, []);

  const signUp = useCallback(async (email: string, password: string) => {
    const auth = await getAuthLazy();
    const { createUserWithEmailAndPassword } = await import("firebase/auth");
    const cred = await createUserWithEmailAndPassword(auth, email.trim(), password);
    const r = (await verifiedRole(cred.user, true)) ?? "user";
    setUser({ uid: cred.user.uid, email: cred.user.email });
    setRole(r);
    return r;
  }, []);

  const resetPassword = useCallback(async (email: string) => {
    const auth = await getAuthLazy();
    const { sendPasswordResetEmail } = await import("firebase/auth");
    // Same outcome whether or not the account exists (no enumeration).
    const url = typeof window === "undefined" ? undefined : `${window.location.origin}/login`;
    const send = (withUrl: boolean) =>
      sendPasswordResetEmail(auth, email.trim(), withUrl && url ? { url } : undefined);
    try {
      await send(true);
    } catch (e) {
      const code = (e as { code?: string } | null)?.code;
      // Unknown email: stay silent. Unapproved return address: send a plain reset email instead of dropping it.
      if (code === "auth/user-not-found" || code === "auth/invalid-email") return;
      if (
        code === "auth/unauthorized-continue-uri" ||
        code === "auth/invalid-continue-uri" ||
        code === "auth/missing-continue-uri"
      ) {
        await send(false).catch((e2) => {
          if (e2?.code !== "auth/user-not-found") throw e2;
        });
        return;
      }
      throw e;
    }
  }, []);

  const signOut = useCallback(async () => {
    const auth = await getAuthLazy();
    const u = auth.currentUser;
    if (u && role === "owner")
      await studioLogout({ data: { token: await u.getIdToken() } }).catch(() => {});
    const { signOut: so } = await import("firebase/auth");
    await so(auth);
    setUser(null);
    setRole(null);
  }, [role]);

  const value = useMemo(
    () => ({
      // Plain visitors are guests straight away: nothing to wait for.
      ready: active ? ready : true,
      user,
      role,
      settings,
      getToken,
      signIn,
      signUp,
      resetPassword,
      signOut,
    }),
    [active, ready, user, role, settings, getToken, signIn, signUp, resetPassword, signOut],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAuth() {
  const c = useContext(Ctx);
  if (!c) throw new Error("useAuth must be used inside AuthProvider");
  return c;
}
