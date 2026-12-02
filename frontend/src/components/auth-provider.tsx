"use client";

import React, { createContext, useCallback, useContext, useEffect, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { apiFetch, clearTokens, getAccessToken, setTokens } from "@/lib/api";
import { DICTIONARY, Lang } from "@/lib/i18n";

export interface UserProfile {
  id: string;
  username: string;
  email: string;
  full_name_en: string;
  full_name_km?: string;
  phone: string;
  role_code: string;
  role_name_en: string;
  branch_id?: string | null;
  preferred_lang: Lang;
  permissions: Record<string, Record<string, boolean>>;
}

interface AuthContextValue {
  user: UserProfile | null;
  loading: boolean;
  lang: Lang;
  setLang: (l: Lang) => void;
  exchangeRate: number;
  setExchangeRate: (r: number) => void;
  t: (typeof DICTIONARY)["en"] | (typeof DICTIONARY)["km"];
  can: (module: string, action?: string) => boolean;
  login: (username: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  refreshProfile: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<UserProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [lang, setLangState] = useState<Lang>("en");
  const [exchangeRate, setExchangeRate] = useState<number>(4050);
  const pathname = usePathname();
  const router = useRouter();

  const refreshProfile = useCallback(async () => {
    const token = getAccessToken();
    if (!token) {
      setUser(null);
      setLoading(false);
      return;
    }
    try {
      const me = await apiFetch<UserProfile>("/auth/me");
      setUser(me);
      if (me.preferred_lang === "km" || me.preferred_lang === "en") {
        setLangState(me.preferred_lang);
      }
      const settings = await apiFetch<{ exchange_rate_khr: number }>("/settings");
      if (settings?.exchange_rate_khr) {
        setExchangeRate(settings.exchange_rate_khr);
      }
    } catch {
      clearTokens();
      setUser(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    refreshProfile();
  }, [refreshProfile]);

  useEffect(() => {
    if (!loading && !user && pathname !== "/login") {
      router.replace("/login");
    }
  }, [loading, user, pathname, router]);

  const setLang = async (l: Lang) => {
    setLangState(l);
    if (user) {
      try {
        await apiFetch("/auth/me/language", {
          method: "PATCH",
          body: JSON.stringify({ preferred_lang: l }),
        });
      } catch {
        // non-blocking
      }
    }
  };

  const can = useCallback(
    (module: string, action = "view"): boolean => {
      if (!user) return false;
      if (user.role_code === "SUPER_ADMIN") return true;
      const mod = user.permissions?.[module];
      if (!mod) return false;
      if (mod.can_manage) return true;
      const key = `can_${action}`;
      return Boolean(mod[key]);
    },
    [user]
  );

  const login = async (username: string, password: string) => {
    const res = await apiFetch<{
      access_token: string;
      refresh_token: string;
      user: UserProfile;
    }>("/auth/login", {
      method: "POST",
      body: JSON.stringify({ username, password }),
    });
    setTokens(res.access_token, res.refresh_token);
    setUser(res.user);
    if (res.user.preferred_lang === "km" || res.user.preferred_lang === "en") {
      setLangState(res.user.preferred_lang);
    }
    try {
      const settings = await apiFetch<{ exchange_rate_khr: number }>("/settings");
      if (settings?.exchange_rate_khr) setExchangeRate(settings.exchange_rate_khr);
    } catch {
      // ignore
    }
    router.push("/");
  };

  const logout = async () => {
    try {
      await apiFetch("/auth/logout", { method: "POST" });
    } catch {
      // ignore
    }
    clearTokens();
    setUser(null);
    router.push("/login");
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        loading,
        lang,
        setLang,
        exchangeRate,
        setExchangeRate,
        t: DICTIONARY[lang],
        can,
        login,
        logout,
        refreshProfile,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside AuthProvider");
  return ctx;
}
