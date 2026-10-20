import { createContext, useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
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

function readStoredUser(): User | null {
  const raw = localStorage.getItem(USER_KEY);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as User;
  } catch {
    return null;
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(readStoredUser);
  const [isLoading, setIsLoading] = useState(true);

  const logout = useCallback(() => {
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(USER_KEY);
    setUser(null);
  }, []);

  const refreshUser = useCallback(async () => {
    try {
      const res = await authApi.me();
      setUser(res.user);
      localStorage.setItem(USER_KEY, JSON.stringify(res.user));
      return res.user;
    } catch {
      return null;
    }
  }, []);

  useEffect(() => {
    registerUnauthorizedHandler(() => setUser(null));
  }, []);

  // Rehydrate/verify session on load via GET /api/auth/me
  useEffect(() => {
    const token = localStorage.getItem(TOKEN_KEY);
    if (!token) {
      setIsLoading(false);
      return;
    }
    refreshUser().finally(() => setIsLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const login = useCallback(async (email: string, password: string) => {
    const res = await authApi.login({ email, password });
    localStorage.setItem(TOKEN_KEY, res.token);
    localStorage.setItem(USER_KEY, JSON.stringify(res.user));
    setUser(res.user);
    // Fetch the full profile in the background (skills, interests, etc.)
    refreshUser();
    return res.user;
  }, [refreshUser]);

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
      localStorage.setItem(TOKEN_KEY, res.token);
      localStorage.setItem(USER_KEY, JSON.stringify(res.user));
      setUser(res.user);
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
      refreshUser,
      logout,
    }),
    [user, isLoading, login, register, refreshUser, logout]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
