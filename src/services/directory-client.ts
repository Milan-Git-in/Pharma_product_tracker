import type { ApiResponse, Department, Group, Role, User } from "@/domain/types";
import type { AuthUserDto } from "../../lib/auth/user";
import { authDtoToUser, createIdempotencyKey, getCsrfCookie } from "./auth-client";

type DirectoryData = {
  users: AuthUserDto[];
  groups: Group[];
};

type UserManagementDirectory = DirectoryData & {
  departments: Department[];
};

type UserManagementBootstrap = {
  users: User[];
  groups: Group[];
  departments: Department[];
};

type GroupAccessBootstrap = {
  users: User[];
  groups: Group[];
};

function requestFailure<T>(result: ApiResponse<unknown>): ApiResponse<T> {
  return {
    ok: false,
    error: result.error ?? { code: "INVALID_RESPONSE", message: "Directory data is unavailable." },
  };
}

async function request<T>(path: string, init?: RequestInit): Promise<ApiResponse<T>> {
  let response: Response;
  try {
    response = await fetch(path, {
      ...init,
      credentials: "same-origin",
      cache: "no-store",
    });
  } catch {
    return {
      ok: false,
      error: { code: "NETWORK_ERROR", message: "The user directory service could not be reached." },
    };
  }

  const text = await response.text();
  let payload: unknown;
  try {
    payload = text ? JSON.parse(text) : {};
  } catch {
    return {
      ok: false,
      error: { code: "INVALID_RESPONSE", message: "The user directory service returned invalid data." },
    };
  }

  if (!response.ok) {
    const error = (payload as { error?: { code?: string; message?: string } })?.error;
    return {
      ok: false,
      error: {
        code: error?.code || "DIRECTORY_REQUEST_FAILED",
        message: error?.message || "The user directory request failed.",
      },
    };
  }

  const data = (payload as { data?: T })?.data;
  if (data === undefined) {
    return {
      ok: false,
      error: { code: "INVALID_RESPONSE", message: "The user directory service omitted its response data." },
    };
  }
  return { ok: true, data };
}

function mutation<T>(method: "POST" | "PATCH", path: string, body: unknown): Promise<ApiResponse<T>> {
  const csrfToken = getCsrfCookie();
  if (!csrfToken) {
    return Promise.resolve({
      ok: false,
      error: { code: "CSRF_TOKEN_MISSING", message: "The session CSRF token is unavailable. Refresh and retry." },
    } satisfies ApiResponse<never>);
  }
  return request<T>(path, {
    method,
    headers: {
      "Content-Type": "application/json",
      "Idempotency-Key": createIdempotencyKey(),
      "X-CSRF-Token": csrfToken,
    },
    body: JSON.stringify(body),
  });
}

function mapDirectory(data: DirectoryData) {
  return {
    ...data,
    users: data.users.map(authDtoToUser),
  };
}

export const directoryClient = {
  async getUserManagementBootstrap(): Promise<ApiResponse<UserManagementBootstrap>> {
    const result = await request<UserManagementDirectory>("/api/admin/users");
    if (!result.ok || !result.data) {
      return requestFailure(result);
    }
    return {
      ok: true,
      data: { ...mapDirectory(result.data), departments: result.data.departments },
    };
  },

  async getGroupAccessBootstrap(): Promise<ApiResponse<GroupAccessBootstrap>> {
    const result = await request<DirectoryData>("/api/admin/groups");
    if (!result.ok || !result.data) {
      return requestFailure(result);
    }
    return { ok: true, data: mapDirectory(result.data) };
  },

  async createUser(
    payload: {
      userId: string;
      fullName: string;
      departmentId: string;
      groupIds: string[];
      eSignMeanings: User["eSignMeanings"];
    },
    reason: string,
  ): Promise<ApiResponse<{ user: User; temporaryPassword: string }>> {
    const result = await mutation<{ user: AuthUserDto; temporaryPassword: string }>(
      "POST",
      "/api/admin/users",
      { ...payload, reason },
    );
    if (!result.ok || !result.data) return requestFailure(result);
    return {
      ok: true,
      data: { ...result.data, user: authDtoToUser(result.data.user) },
    };
  },

  async updateUser(
    id: string,
    updates: Pick<User, "fullName" | "departmentId" | "groupIds" | "eSignMeanings">,
    version: number,
    reason: string,
  ): Promise<ApiResponse<{ user: User }>> {
    const result = await mutation<{ user: AuthUserDto }>("PATCH", `/api/admin/users/${encodeURIComponent(id)}`, {
      ...updates,
      version,
      reason,
    });
    if (!result.ok || !result.data) return requestFailure(result);
    return { ok: true, data: { user: authDtoToUser(result.data.user) } };
  },

  async userAction(
    id: string,
    action: string,
    version: number,
    reason: string,
  ): Promise<ApiResponse<{ user: User; temporaryPassword?: string }>> {
    const result = await mutation<{ user: AuthUserDto; temporaryPassword?: string }>("POST", `/api/admin/users/${encodeURIComponent(id)}`, {
      action,
      version,
      reason,
    });
    if (!result.ok || !result.data) return requestFailure(result);
    return {
      ok: true,
      data: { ...result.data, user: authDtoToUser(result.data.user) },
    };
  },

  createGroup(
    group: { name: string; role: Role; permissions: string[]; active: boolean },
    reason: string,
  ): Promise<ApiResponse<{ group: Group }>> {
    return mutation<{ group: Group }>("POST", "/api/admin/groups", { ...group, reason });
  },

  updateGroup(
    id: string,
    updates: Partial<Pick<Group, "name" | "role" | "active">>,
    version: number,
    reason: string,
  ): Promise<ApiResponse<{ group: Group }>> {
    return mutation<{ group: Group }>("PATCH", `/api/admin/groups/${encodeURIComponent(id)}`, {
      ...updates,
      version,
      reason,
    });
  },

  updateGroupPermissions(
    id: string,
    permissions: string[],
    version: number,
    reason: string,
  ): Promise<ApiResponse<{ group: Group }>> {
    return mutation<{ group: Group }>("PATCH", `/api/admin/groups/${encodeURIComponent(id)}`, {
      permissions,
      version,
      reason,
    });
  },
};
