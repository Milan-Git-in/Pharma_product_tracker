/**
 * Session Context & Active Role Management
 * Identity is a user id in the directory. Role and permissions are derived
 * from that user's live group membership, and both refresh when users or
 * groups are written.
 */

import React, { createContext, useContext, useState, useEffect } from "react";
import { Role, User } from "@/domain/types";
import { initializeSeedData } from "@/config/seed";
import { authClient } from "./auth-client";

import { getAllTerms, subscribeTerms, TermsDictionary } from "@/config/terms";

interface SessionContextType {
  currentRole: Role;
  currentUser: User | null;
  ready: boolean;
  setRole: (role: Role) => Promise<boolean>;
  login: (user: User) => Promise<boolean>;
  logout: () => Promise<void>;
  isDevMode: boolean;
  setDevMode: (active: boolean) => void;
  terms: TermsDictionary;
  term: (key: keyof TermsDictionary) => string;
  resetAllData: () => Promise<void>;
}

const SessionContext = createContext<SessionContextType | null>(null);

const ROLES: Role[] = ["ADMIN", "INITIATOR", "HOD", "QA"];

function readStoredRole(): Role | null {
  if (typeof window === "undefined") return null;
  const saved = window.localStorage.getItem("pts_active_role") as Role;
  return ROLES.includes(saved) ? saved : null;
}

function persistRole(role: Role | null) {
  if (typeof window === "undefined") return;
  if (role) window.localStorage.setItem("pts_active_role", role);
  else window.localStorage.removeItem("pts_active_role");
}

export const SessionProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [currentRole, setCurrentRole] = useState<Role>("ADMIN");
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [ready, setReady] = useState(false);
  const [isDevMode, setIsDevMode] = useState(process.env.NODE_ENV !== "production");
  const [terms, setTermsState] = useState<TermsDictionary>(getAllTerms());

  useEffect(() => {
    return subscribeTerms((latest) => {
      setTermsState(latest);
    });
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const searchParams = new URLSearchParams(window.location.search);
    const hashParams = window.location.hash.includes("dev=1");
    if (process.env.NODE_ENV !== "production" && (searchParams.get("dev") === "1" || hashParams)) {
      setIsDevMode(true);
    }
  }, []);

  const commit = (user: User | null, role: Role) => {
    setCurrentUser(user ? { ...user } : null);
    setCurrentRole(role);
    persistRole(user ? role : null);
  };

  useEffect(() => {
    let cancelled = false;

    const init = async () => {
      try {
        const [session] = await Promise.all([
          authClient.session(),
          initializeSeedData(false).catch((seedError) => {
            console.error("Could not initialize local seed data.", seedError);
          }),
        ]);
        if (cancelled) return;
        const storedRole = readStoredRole();
        if (session.ok && session.data) {
          const user = session.data.user;
          const userRoles = user.roles ?? [];
          if (user.status === "ACTIVE" && userRoles.length > 0) {
            const role = storedRole && userRoles.includes(storedRole) ? storedRole : userRoles[0];
            commit(user, role);
          }
        } else if (session.status !== 401) {
          console.error("Could not restore the PostgreSQL-backed auth session.", session.error);
        }
      } catch (error) {
        console.error("Could not initialize the application session.", error);
      } finally {
        if (!cancelled) setReady(true);
      }
    };

    void init();

    return () => {
      cancelled = true;
    };
  }, []);

  const login = async (user: User): Promise<boolean> => {
    const roles = user.roles ?? [];
    if (user.status !== "ACTIVE" || roles.length === 0) {
      return false;
    }
    const storedRole = readStoredRole();
    const role = storedRole && roles.includes(storedRole) ? storedRole : roles[0];
    commit(user, role);
    return true;
  };

  const logout = async () => {
    if (!currentUser) return;
    const result = await authClient.logout();
    if (!result.ok) {
      throw new Error(result.error?.message || "Could not end the server session.");
    }
    commit(null, currentRole);
  };

  const handleSetRole = async (role: Role): Promise<boolean> => {
    if (!currentUser || !(currentUser.roles ?? []).includes(role)) return false;
    commit(currentUser, role);
    return true;
  };

  const handleResetData = async () => {
    await initializeSeedData(true);
  };

  const term = (key: keyof TermsDictionary) => {
    return terms[key] || key;
  };

  return (
    <SessionContext.Provider
      value={{
        currentRole,
        currentUser,
        ready,
        setRole: handleSetRole,
        login,
        logout,
        isDevMode,
        setDevMode: setIsDevMode,
        terms,
        term,
        resetAllData: handleResetData,
      }}
    >
      {children}
    </SessionContext.Provider>
  );
};

const FALLBACK_DEFAULT_TERMS = getAllTerms();

export function useSession() {
  const context = useContext(SessionContext);
  if (!context) {
    return {
      currentRole: "INITIATOR" as Role,
      currentUser: null as User | null,
      ready: false,
      setRole: async () => false,
      login: async () => false,
      logout: async () => {},
      isDevMode: true,
      setDevMode: () => {},
      terms: FALLBACK_DEFAULT_TERMS,
      term: (key: keyof TermsDictionary) => FALLBACK_DEFAULT_TERMS[key] || key,
      resetAllData: async () => {},
    };
  }
  return context;
}
