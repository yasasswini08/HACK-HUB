import { createContext, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { authApi } from "@/api/auth";
import { TOKEN_KEY, USER_KEY, registerUnauthorizedHandler } from "@/api/client";
import type { Role, User } from "@/types";

interface AuthContextValue {
  user: User | null;
  role: Role | null;
  isLoading: boolean;
  isAuthenticated: boolean;
  login: (email: string, password: string) => Promise<User>;
  register: (
    name: string,
    email: string,
    password: string,
    githubVerificationTicket?: string,
    profileDetails?: {
      knownTechnologies?: string[];
      customTechnologies?: string[];
      experienceLevel?: "beginner" | "intermediate" | "advanced";
      preferredDomains?: string[];
      customDomains?: string[];
      interests?: string[];
      isGettingStarted?: boolean;
    }
  ) => Promise<User>;
  refreshUser: () => Promise<User | null>;
  logout: () => void;
}

// eslint-disable-next-line react-refresh/only-export-components
export const AuthContext = createContext<AuthContextValue | undefined>(undefined);

const VALID_ROLES = new Set<Role>(["student", "organizer", "judge", "admin"]);

function decodeJwtPayload(token: string): Record<string, unknown> | null {
  const parts = token.split(".");
  if (parts.length !== 3 || !parts[1]) return null;
  try {
    const base64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const padded = base64.padEnd(Math.ceil(base64.length / 4) * 4, "=");
    const json = atob(padded);
    const parsed = JSON.parse(json);
    return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function clearAuthStorage() {
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(USER_KEY);
}

function readInitialAuthState(): {
  initialUser: User | null;
  hasToken: boolean;
  needsBlockingValidation: boolean;
} {
  const token = localStorage.getItem(TOKEN_KEY);
  if (!token) {
    // Discard orphan cached user when no JWT token exists
    if (localStorage.getItem(USER_KEY)) {
      localStorage.removeItem(USER_KEY);
    }
    return { initialUser: null, hasToken: false, needsBlockingValidation: false };
  }

  const jwtPayload = decodeJwtPayload(token);
  if (!jwtPayload) {
    // Malformed / non-JWT token in storage — require blocking server check or clear if clearly corrupt
    return { initialUser: null, hasToken: true, needsBlockingValidation: true };
  }

  if (typeof jwtPayload.exp === "number" && jwtPayload.exp * 1000 <= Date.now()) {
    // Locally expired token — clear immediately to avoid protected content flash
    clearAuthStorage();
    return { initialUser: null, hasToken: false, needsBlockingValidation: false };
  }

  const rawUser = localStorage.getItem(USER_KEY);
  if (!rawUser) {
    return { initialUser: null, hasToken: true, needsBlockingValidation: true };
  }

  try {
    const parsed = JSON.parse(rawUser) as User & { id?: string; accountStatus?: string };
    const cachedId = parsed?._id || parsed?.id;
    const cachedRole = parsed?.role;
    const tokenId = typeof jwtPayload.id === "string" ? jwtPayload.id : "";
    const tokenRole = typeof jwtPayload.role === "string" ? jwtPayload.role : "";

    const isValidShape =
      Boolean(parsed && typeof parsed === "object" && cachedId) &&
      Boolean(cachedRole && VALID_ROLES.has(cachedRole)) &&
      parsed.accountStatus !== "deactivated" &&
      parsed.accountStatus !== "pending_activation";

    // Reject tampered cached user data whose role or user ID disagrees with the JWT payload
    const matchesToken =
      (!tokenId || String(cachedId) === tokenId) &&
      (!tokenRole || cachedRole === tokenRole);

    if (isValidShape && matchesToken) {
      return { initialUser: parsed, hasToken: true, needsBlockingValidation: false };
    }
  } catch {
    // Corrupted JSON in USER_KEY
  }

  localStorage.removeItem(USER_KEY);
  return { initialUser: null, hasToken: true, needsBlockingValidation: true };
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const initialRef = useRef<ReturnType<typeof readInitialAuthState> | null>(null);
  if (!initialRef.current) {
    initialRef.current = readInitialAuthState();
  }

  const [user, setUser] = useState<User | null>(initialRef.current.initialUser);
  const [isLoading, setIsLoading] = useState(initialRef.current.needsBlockingValidation);
  const sessionGenRef = useRef(0);

  const logout = useCallback(() => {
    sessionGenRef.current += 1;
    clearAuthStorage();
    setUser(null);
    setIsLoading(false);
  }, []);

  const refreshUser = useCallback(async (expectedGen?: number) => {
    const targetGen = expectedGen ?? sessionGenRef.current;
    if (!localStorage.getItem(TOKEN_KEY)) {
      return null;
    }
    try {
      const res = await authApi.me();
      if (sessionGenRef.current !== targetGen || !localStorage.getItem(TOKEN_KEY)) {
        return null;
      }
      setUser(res.user);
      localStorage.setItem(USER_KEY, JSON.stringify(res.user));
      return res.user;
    } catch (err: any) {
      if (sessionGenRef.current === targetGen && (err?.status === 401 || err?.status === 403)) {
        clearAuthStorage();
        setUser(null);
      }
      return null;
    }
  }, []);

  useEffect(() => {
    registerUnauthorizedHandler(() => {
      sessionGenRef.current += 1;
      clearAuthStorage();
      setUser(null);
      setIsLoading(false);
    });

    const onStorage = (e: StorageEvent) => {
      if ((e.key === TOKEN_KEY || e.key === USER_KEY || e.key === null) && !localStorage.getItem(TOKEN_KEY)) {
        sessionGenRef.current += 1;
        setUser(null);
        setIsLoading(false);
      }
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  // Always revalidate session against backend GET /api/auth/me without blocking cached unexpired sessions
  useEffect(() => {
    if (!initialRef.current?.hasToken) {
      setIsLoading(false);
      return;
    }
    const gen = sessionGenRef.current;
    refreshUser(gen).finally(() => {
      if (sessionGenRef.current === gen) {
        setIsLoading(false);
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const login = useCallback(
    async (email: string, password: string) => {
      const res = await authApi.login({ email, password });
      sessionGenRef.current += 1;
      const gen = sessionGenRef.current;
      localStorage.setItem(TOKEN_KEY, res.token);
      localStorage.setItem(USER_KEY, JSON.stringify(res.user));
      setUser(res.user);
      setIsLoading(false);
      // Fetch the full profile in the background (skills, interests, etc.)
      refreshUser(gen);
      return res.user;
    },
    [refreshUser]
  );

  const register = useCallback(
    async (
      name: string,
      email: string,
      password: string,
      githubVerificationTicket = "",
      profileDetails?: {
        knownTechnologies?: string[];
        customTechnologies?: string[];
        experienceLevel?: "beginner" | "intermediate" | "advanced";
        preferredDomains?: string[];
        customDomains?: string[];
        interests?: string[];
        isGettingStarted?: boolean;
      }
    ) => {
      const res = await authApi.register({
        name,
        email,
        password,
        githubVerificationTicket,
        ...profileDetails,
      });
      sessionGenRef.current += 1;
      localStorage.setItem(TOKEN_KEY, res.token);
      localStorage.setItem(USER_KEY, JSON.stringify(res.user));
      setUser(res.user);
      setIsLoading(false);
      return res.user;
    },
    []
  );

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      role: user?.role ?? null,
      isLoading,
      isAuthenticated: !!user,
      login,
      register,
      refreshUser: () => refreshUser(),
      logout,
    }),
    [user, isLoading, login, register, refreshUser, logout]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
