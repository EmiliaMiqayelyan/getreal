import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronRight, Copy, Plus, X } from "lucide-react";

import { Header } from "@/components/layout/AdminHeader";
import { RoleManagementModal } from "@/components/roles/RoleManagementModal";
import { AppLoader } from "@/components/ui/AppLoader";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { IdPill } from "@/components/ui/Badge";
import { ScrollTable } from "@/components/ui/ScrollTable";
import { SearchField } from "@/components/ui/SearchField";
import { Select } from "@/components/ui/Select";
import { PINNED_HEADER, SUB_ROW_PAD, TABLE_HEADER } from "@/constants/table";
import { useRolesUsers } from "@/context/RolesUsersContext";
import { useApiFeedback } from "@/hooks/useApiFeedback";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import { usePagedList } from "@/hooks/usePagedList";
import { PaginationBar } from "@/components/ui/PaginationBar";
import { useScrollLock } from "@/hooks/useScrollLock";
import {
  isApiConfigured,
  mapApiRoleToManagedRole,
  mapRoleUserTypeToApiRole,
  roleWriteName,
  rolesApi,
  usersApi,
} from "@/lib/api";
import {
  findManagedRoleForUser,
  isUnassignedRoleRow,
  isUnsavedRole,
  loadRolesDirectory,
  serverRoleId,
  withPersonalPermissions,
  withServerRolePermissions,
} from "@/lib/rolesDirectory";
import type { ManagedRole, RolePermissions, RoleUser } from "@/types/admin";
import { cn } from "@/utils/cn";
import { isUuid, publicCode } from "@/utils/entityIds";
import {
  ROLE_PERMISSION_GROUPS,
  apiPermissionNames,
  apiPermissionsFor,
  permissionsForRoleType,
  personalPermissionsFor,
  toggleUiPermission,
} from "@/utils/rolePermissions";
import { type UserFormErrors, validateUserForm } from "@/utils/rolesUsers";

function rolePreviewId(user: RoleUser, roles: ManagedRole[]) {
  const type = user.type.trim().toLowerCase();
  const match = roles.find((role) => {
    if (
      user.roleId &&
      (role.recordId === user.roleId || role.id === user.roleId)
    ) {
      return true;
    }
    return role.name.trim().toLowerCase() === type;
  });
  return publicCode(user.roleCode, match?.roleCode) ?? "N/A";
}

const FALLBACK_ROLE_OPTIONS = [
  "Superadmin",
  "Manager",
  "Warehouse Worker",
  "Driver",
] as const;

type DraftState = {
  id?: string;
  recordId?: string;
  name: string;
  email: string;
  password: string;
  phone: string;
  type: string;
};

function serverUserId(user: { id?: string; recordId?: string }) {
  if (user.recordId && isUuid(user.recordId)) return user.recordId;
  if (user.id && isUuid(user.id)) return user.id;
  return undefined;
}

function emptyDraft(): DraftState {
  return {
    name: "",
    email: "",
    password: "",
    phone: "",
    type: "Manager",
  };
}

function toDraft(user: RoleUser): DraftState {
  return {
    id: user.id,
    recordId: user.recordId,
    name: user.name,
    email: user.email,
    password: "",
    phone: user.phone,
    type: user.type,
  };
}

function PermissionCheckbox({
  checked,
  label,
  disabled,
  title,
  onChange,
}: {
  checked: boolean;
  label: string;
  disabled?: boolean;
  title?: string;
  onChange: () => void;
}) {
  return (
    <label
      title={title}
      className={cn(
        "flex items-start gap-2.5 text-[13px] text-[#111118]",
        disabled ? "cursor-not-allowed opacity-60" : "cursor-pointer",
      )}
    >
      <button
        type="button"
        role="checkbox"
        aria-checked={checked}
        disabled={disabled}
        onClick={onChange}
        className={cn(
          "mt-0.5 flex size-[16px] shrink-0 items-center justify-center rounded-[3px] border transition-colors",
          checked
            ? "border-[#111118] bg-[#111118] text-white"
            : "border-[#00000014] bg-white",
        )}
      >
        {checked ? <Check size={11} strokeWidth={3} /> : null}
      </button>
      <span>{label}</span>
    </label>
  );
}

const ROLE_ROW =
  "grid grid-cols-[24px_112px_minmax(0,1fr)_minmax(0,1.2fr)_minmax(0,0.9fr)_minmax(0,0.9fr)_56px] items-center gap-x-4 px-4";

export default function RolesPage() {
  useDocumentTitle("Roles");

  const {
    users,
    setUsers,
    removeUser,
    managedRoles,
    setManagedRoles,
    sessionPermissions,
  } = useRolesUsers();
  const [loadingUsers, setLoadingUsers] = useState(() => isApiConfigured());
  const directoryLoadRef = useRef(0);
  const editRequestRef = useRef(0);
  const { notifyApiError, showSuccess } = useApiFeedback();
  const [draftPermissions, setDraftPermissions] = useState<
    Record<string, RolePermissions>
  >({});
  const [query, setQuery] = useState("");
  const [roleFilter, setRoleFilter] = useState("");
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [draft, setDraft] = useState<DraftState>(emptyDraft);
  const [formErrors, setFormErrors] = useState<UserFormErrors>({});
  const [modalOpen, setModalOpen] = useState(false);
  const [roleMgmtOpen, setRoleMgmtOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [pending, setPending] = useState<string | null>(null);
  const [personalStatus, setPersonalStatus] = useState<
    Record<string, "loading" | "ready" | "error">
  >({});
  const managedRolesRef = useRef(managedRoles);
  /** Debounced checkbox saves that have not been sent yet, by user id. */
  const queuedSaves = useRef(
    new Map<
      string,
      {
        timer: ReturnType<typeof setTimeout>;
        user: RoleUser;
        next: RolePermissions;
      }
    >(),
  );
  /** Latest save request per user id; later saves and reloads wait for it. */
  const activeSaves = useRef(new Map<string, Promise<void>>());
  managedRolesRef.current = managedRoles;
  useScrollLock(modalOpen);

  /** Latest flushQueuedSave, so unmount can send saves still waiting on a timer. */
  const flushQueuedSaveRef = useRef<(userId: string) => void>(() => {});

  useEffect(() => {
    const queued = queuedSaves.current;
    const flushRef = flushQueuedSaveRef;
    return () => {
      for (const userId of [...queued.keys()]) flushRef.current(userId);
    };
  }, []);

  const roleOptions = useMemo(() => {
    const fromTemplates = managedRoles.map((role) => role.name);
    const fromUsers = users.map((user) => user.type);
    if (fromTemplates.length > 0) {
      return Array.from(new Set([...fromTemplates, ...fromUsers]));
    }
    return Array.from(
      new Set([...FALLBACK_ROLE_OPTIONS, ...fromTemplates, ...fromUsers]),
    );
  }, [managedRoles, users]);

  const filteredUsers = useMemo(() => {
    const normalized = query.trim().toLowerCase();
    return users.filter((user) => {
      const matchesQuery =
        !normalized ||
        user.id.toLowerCase().includes(normalized) ||
        user.roleCode?.toLowerCase().includes(normalized) ||
        user.roleId?.toLowerCase().includes(normalized) ||
        user.name.toLowerCase().includes(normalized) ||
        user.email.toLowerCase().includes(normalized) ||
        user.phone.includes(normalized);

      const matchesRole = !roleFilter || user.type === roleFilter;
      return matchesQuery && matchesRole;
    });
  }, [query, roleFilter, users]);

  const userWindow = usePagedList(filteredUsers, `${query}|${roleFilter}`);

  function permissionsFor(user: RoleUser) {
    return draftPermissions[user.id] ?? user.permissions;
  }

  const refreshDirectory = useCallback(async () => {
    const loadId = ++directoryLoadRef.current;
    const next = await loadRolesDirectory();
    if (loadId !== directoryLoadRef.current) return;
    setUsers(next.users);
    setManagedRoles(next.roles);
  }, [setManagedRoles, setUsers]);

  useEffect(() => {
    if (!isApiConfigured()) return;
    let cancelled = false;
    void refreshDirectory()
      .catch((error) => {
        if (!cancelled) notifyApiError(error, "Failed to load roles.");
      })
      .finally(() => {
        if (!cancelled) setLoadingUsers(false);
      });
    return () => {
      cancelled = true;
    };
  }, [notifyApiError, refreshDirectory]);

  /** Saves the checkboxes beyond the role as this user's personal permissions. */
  const persistUserPermissions = useCallback(
    async (user: RoleUser, permissions: RolePermissions) => {
      const role = findManagedRoleForUser(user, managedRolesRef.current);
      const personal = personalPermissionsFor(
        permissions,
        role,
        user.personalPermissions,
      );
      // Only drop the draft this save sent; a newer click made while the
      // request was in flight must stay visible until its own save lands.
      const clearDraft = () =>
        setDraftPermissions((current) => {
          if (current[user.id] !== permissions) return current;
          const draft = { ...current };
          delete draft[user.id];
          return draft;
        });
      const applyToUser = (saved: string[]) =>
        setUsers((current) =>
          current.map((entry) =>
            entry.id === user.id
              ? { ...entry, permissions, personalPermissions: saved }
              : entry,
          ),
        );

      if (!isApiConfigured()) {
        applyToUser(personal);
        clearDraft();
        return;
      }

      const pathId = serverUserId(user);
      if (!pathId) {
        notifyApiError(
          new Error("This user is not linked to a server record."),
          "Failed to update permissions.",
        );
        clearDraft();
        return;
      }

      setPending(`apply:${user.id}`);
      try {
        const updated = await usersApi.updatePermissions(pathId, personal);
        // Keep the checkbox state the user chose. The API stores coarse strings
        // (e.g. manage:distributors) and mapping the response would re-check
        // every sibling in the section.
        applyToUser(
          Array.isArray(updated.personalPermissions)
            ? apiPermissionNames(updated.personalPermissions)
            : personal,
        );
      } catch (error) {
        notifyApiError(error, "Failed to update permissions.");
      } finally {
        clearDraft();
        setPending(null);
      }
    },
    [notifyApiError, setUsers],
  );

  /** Runs saves for the same user one after another, in click order. */
  const savePersonalPermissions = useCallback(
    (user: RoleUser, next: RolePermissions) => {
      const saves = activeSaves.current;
      const run = (saves.get(user.id) ?? Promise.resolve()).then(() =>
        persistUserPermissions(user, next),
      );
      saves.set(user.id, run);
      void run.finally(() => {
        if (saves.get(user.id) === run) saves.delete(user.id);
      });
      return run;
    },
    [persistUserPermissions],
  );

  /** Sends a debounced save now instead of waiting for its timer. */
  const flushQueuedSave = useCallback(
    (userId: string) => {
      const queued = queuedSaves.current.get(userId);
      if (!queued) return;
      clearTimeout(queued.timer);
      queuedSaves.current.delete(userId);
      void savePersonalPermissions(queued.user, queued.next);
    },
    [savePersonalPermissions],
  );
  flushQueuedSaveRef.current = flushQueuedSave;

  const loadPersonalPermissions = useCallback(
    async (user: RoleUser) => {
      if (!isApiConfigured() || isUnassignedRoleRow(user)) return;
      const pathId = serverUserId(user);
      if (!pathId) {
        notifyApiError(
          new Error("This user is not linked to a server record."),
          "Failed to load this user's permissions.",
        );
        setPersonalStatus((current) => ({ ...current, [user.id]: "error" }));
        return;
      }
      setPersonalStatus((current) => ({ ...current, [user.id]: "loading" }));
      // Reading before an unsent or in-flight save lands would show the old list.
      flushQueuedSave(user.id);
      await activeSaves.current.get(user.id);
      try {
        const role = findManagedRoleForUser(user, managedRolesRef.current);
        const roleId = role ? serverRoleId(role) : undefined;
        const [remote, remoteRole] = await Promise.all([
          usersApi.getById(pathId),
          roleId ? rolesApi.getById(roleId) : null,
        ]);
        const personal = apiPermissionNames(remote.personalPermissions);
        const freshRole =
          role && remoteRole
            ? withServerRolePermissions(
                role,
                apiPermissionNames(remoteRole.permissions),
              )
            : role;
        if (freshRole && freshRole !== role) {
          setManagedRoles((current) =>
            current.map((entry) =>
              entry.id === freshRole.id ? freshRole : entry,
            ),
          );
        }
        setUsers((current) =>
          current.map((entry) =>
            entry.id === user.id
              ? withPersonalPermissions(entry, personal, freshRole)
              : entry,
          ),
        );
        setPersonalStatus((current) => ({ ...current, [user.id]: "ready" }));
      } catch (error) {
        notifyApiError(error, "Failed to load this user's permissions.");
        setPersonalStatus((current) => ({ ...current, [user.id]: "error" }));
      }
    },
    [flushQueuedSave, notifyApiError, setManagedRoles, setUsers],
  );

  function toggleExpand(user: RoleUser) {
    const opening = expandedId !== user.id;
    setExpandedId(opening ? user.id : null);
    if (opening) void loadPersonalPermissions(user);
    else flushQueuedSave(user.id);
  }

  function queuePermissionSave(user: RoleUser, next: RolePermissions) {
    const queued = queuedSaves.current;
    const existing = queued.get(user.id);
    if (existing) clearTimeout(existing.timer);
    queued.set(user.id, {
      user,
      next,
      timer: setTimeout(() => flushQueuedSave(user.id), 350),
    });
  }

  function patchPermission(
    user: RoleUser,
    key: keyof RolePermissions,
    value: boolean,
  ) {
    const current = draftPermissions[user.id] ?? user.permissions;
    const next = toggleUiPermission(current, key, value);
    setDraftPermissions((draft) => ({
      ...draft,
      [user.id]: next,
    }));
    queuePermissionSave(user, next);
  }

  function openCreateModal() {
    editRequestRef.current += 1;
    setDraft(emptyDraft());
    setFormErrors({});
    setModalOpen(true);
  }

  function openEditModal(user: RoleUser) {
    if (isUnassignedRoleRow(user)) {
      editRequestRef.current += 1;
      setDraft({ ...emptyDraft(), type: user.type });
      setFormErrors({});
      setModalOpen(true);
      return;
    }
    const requestId = ++editRequestRef.current;
    const initial = toDraft(user);
    setDraft(initial);
    setFormErrors({});
    setModalOpen(true);
    const pathId =
      user.recordId && isUuid(user.recordId)
        ? user.recordId
        : isUuid(user.id)
          ? user.id
          : undefined;
    if (!isApiConfigured() || !pathId) return;
    void usersApi
      .getById(pathId)
      .then((remote) => {
        if (requestId !== editRequestRef.current) return;
        // Only fill fields the user has not edited since the modal opened.
        setDraft((current) =>
          current.id === user.id
            ? {
                ...current,
                name:
                  current.name !== initial.name
                    ? current.name
                    : [remote.firstName, remote.lastName]
                        .filter(Boolean)
                        .join(" ") ||
                      remote.name ||
                      current.name,
                email:
                  current.email !== initial.email
                    ? current.email
                    : remote.email || current.email,
                phone:
                  current.phone !== initial.phone
                    ? current.phone
                    : remote.phoneNumber || remote.phone || current.phone,
              }
            : current,
        );
      })
      .catch((error) => {
        if (requestId !== editRequestRef.current) return;
        notifyApiError(error, "Failed to load user details.");
      });
  }

  const loadManagedRole = useCallback(
    async (role: ManagedRole) => {
      const pathId =
        role.recordId && isUuid(role.recordId) ? role.recordId : undefined;
      if (!pathId) return null;
      try {
        const remote = await rolesApi.getById(pathId);
        const names = apiPermissionNames(remote.permissions);
        return {
          name: remote.roleName?.trim() || remote.name?.trim() || role.name,
          apiName:
            (remote.roleName ?? remote.name ?? "").trim() || role.apiName,
          recordId: isUuid(remote.id) ? remote.id : role.recordId,
          apiPermissions: names.length ? names : role.apiPermissions,
          permissions: role.permissions,
        };
      } catch (error) {
        notifyApiError(error, "Failed to load role details.");
        return null;
      }
    },
    [notifyApiError],
  );

  function closeModal() {
    if (pending) return;
    editRequestRef.current += 1;
    setModalOpen(false);
    setCopied(false);
    setFormErrors({});
  }

  function splitName(name: string) {
    const parts = name.trim().split(/\s+/).filter(Boolean);
    return {
      firstName: parts[0],
      lastName: parts.slice(1).join(" ") || undefined,
    };
  }

  function roleAssignment(type: string) {
    const match = managedRoles.find((role) => role.name === type);
    const role = mapRoleUserTypeToApiRole(match?.apiName || type);
    const roleId = match ? serverRoleId(match) : undefined;
    return {
      role,
      ...(roleId ? { roleId } : {}),
    };
  }

  async function saveUser() {
    editRequestRef.current += 1;
    if (pending) return;
    const errors = validateUserForm({
      name: draft.name,
      email: draft.email,
      password: draft.password,
      phone: draft.phone,
      type: draft.type,
      isEdit: Boolean(draft.id),
    });
    if (
      isApiConfigured() &&
      !errors.password &&
      draft.password &&
      draft.password.length < 8
    ) {
      errors.password = "Password must be at least 8 characters.";
    }
    setFormErrors(errors);
    if (Object.keys(errors).length) return;

    const name = draft.name.trim();
    const email = draft.email.trim();
    const phone = draft.phone.trim();
    const names = splitName(name);
    const assignment = roleAssignment(draft.type);
    const permissions =
      managedRoles.find((role) => role.name === draft.type)?.permissions ??
      permissionsForRoleType(draft.type);

    if (!isApiConfigured()) {
      if (draft.id) {
        setUsers((current) =>
          current.map((user) =>
            user.id === draft.id
              ? {
                  ...user,
                  name,
                  email,
                  phone,
                  type: draft.type,
                  password: draft.password ? draft.password : user.password,
                  permissions,
                }
              : user,
          ),
        );
      } else {
        setUsers((current) => {
          const max = current.reduce((acc, user) => {
            const n = Number(user.id.replace(/\D/g, ""));
            return Number.isFinite(n) ? Math.max(acc, n) : acc;
          }, 0);
          return [
            ...current,
            {
              id: `U${String(max + 1).padStart(3, "0")}`,
              name,
              email,
              phone,
              type: draft.type,
              password: draft.password,
              permissions,
            },
          ];
        });
      }
      setModalOpen(false);
      setCopied(false);
      setFormErrors({});
      showSuccess(draft.id ? "User updated." : "User created.");
      return;
    }

    setPending("save");
    try {
      if (draft.id) {
        const pathId = serverUserId(draft);
        if (!pathId) {
          throw new Error("This user is not linked to a server record.");
        }
        const previousEmail =
          users.find((user) => user.id === draft.id)?.email.trim() ?? "";
        await usersApi.update(pathId, {
          name,
          ...names,
          ...(email && email !== previousEmail ? { email } : {}),
          ...(draft.password ? { password: draft.password } : {}),
          role: assignment.role,
          ...(assignment.roleId ? { roleId: assignment.roleId } : {}),
          ...(phone ? { phoneNumber: phone } : {}),
        });
        showSuccess("User updated.");
      } else {
        await usersApi.create({
          email,
          password: draft.password,
          name,
          ...names,
          role: assignment.role,
          ...(assignment.roleId ? { roleId: assignment.roleId } : {}),
          ...(phone ? { phoneNumber: phone } : {}),
        });
        showSuccess("User created.");
      }
      setModalOpen(false);
      setCopied(false);
      setFormErrors({});
      try {
        await refreshDirectory();
      } catch (error) {
        notifyApiError(error, "Saved, but the list could not be refreshed.");
      }
    } catch (error) {
      notifyApiError(
        error,
        draft.id ? "Failed to update user." : "Failed to create user.",
      );
    } finally {
      setPending(null);
    }
  }

  async function deleteUser() {
    if (!draft.id || pending) return;

    if (!isApiConfigured()) {
      removeUser(draft.id);
      if (expandedId === draft.id) setExpandedId(null);
      setModalOpen(false);
      setCopied(false);
      setFormErrors({});
      showSuccess("User deleted.");
      return;
    }

    const pathId = serverUserId(draft);
    if (!pathId) {
      notifyApiError(
        new Error("This user is not linked to a server record."),
        "Failed to delete user.",
      );
      return;
    }

    setPending("delete");
    try {
      await usersApi.setBlocked(pathId, true);
      if (expandedId === draft.id) setExpandedId(null);
      setModalOpen(false);
      setCopied(false);
      setFormErrors({});
      showSuccess("User removed.");
      try {
        await refreshDirectory();
      } catch (error) {
        notifyApiError(error, "Removed, but the list could not be refreshed.");
      }
    } catch (error) {
      notifyApiError(error, "Failed to delete user.");
    } finally {
      setPending(null);
    }
  }

  async function saveManagedRole(role: ManagedRole): Promise<ManagedRole> {
    const permissions = apiPermissionsFor(
      role.permissions,
      role.apiPermissions,
    );
    const name = role.name.trim() || "New Role Name";

    if (!isApiConfigured()) {
      const next = { ...role, name };
      setManagedRoles((current) => {
        const exists = current.some((entry) => entry.id === role.id);
        if (exists) {
          return current.map((entry) => (entry.id === role.id ? next : entry));
        }
        return [...current, next];
      });
      showSuccess("Role saved.");
      return next;
    }

    try {
      if (isUnsavedRole(role)) {
        const created = await rolesApi.create({
          name,
          permissions,
        });
        const mapped = mapApiRoleToManagedRole(created, 0);
        const saved: ManagedRole = {
          ...mapped,
          name: mapped.name || name,
          apiName: mapped.apiName || name,
          apiPermissions: Array.isArray(created.permissions)
            ? mapped.apiPermissions
            : permissions,
          permissions: role.permissions,
        };
        setManagedRoles((current) => [
          ...current.filter((entry) => entry.id !== role.id),
          saved,
        ]);
        showSuccess("Role created.");
        return saved;
      }

      const pathId = serverRoleId(role);
      if (!pathId) {
        throw new Error("This role is not linked to a server record.");
      }
      const previous =
        managedRoles.find(
          (entry) => entry.id === role.id || serverRoleId(entry) === pathId,
        ) ?? role;
      const updated = await rolesApi.update(pathId, {
        name: roleWriteName({ ...role, name }),
        permissions,
      });
      const mapped = mapApiRoleToManagedRole(updated, 0);
      const saved: ManagedRole = {
        ...role,
        ...mapped,
        id: role.id,
        name: mapped.name || name,
        apiName: mapped.apiName || role.apiName || name,
        recordId: mapped.recordId || role.recordId,
        apiPermissions: Array.isArray(updated.permissions)
          ? mapped.apiPermissions
          : permissions,
        permissions: role.permissions,
      };
      setManagedRoles((current) =>
        current.map((entry) =>
          entry.id === role.id || serverRoleId(entry) === pathId
            ? saved
            : entry,
        ),
      );
      setUsers((current) =>
        current.map((user) => {
          if (!findManagedRoleForUser(user, [previous])) return user;
          const next = {
            ...user,
            type: saved.name,
            roleId: saved.recordId ?? user.roleId,
            permissions: saved.permissions,
          };
          return user.personalPermissions?.length
            ? withPersonalPermissions(next, user.personalPermissions, saved)
            : next;
        }),
      );
      showSuccess("Role updated.");
      return saved;
    } catch (error) {
      notifyApiError(
        error,
        isUnsavedRole(role)
          ? "Failed to create role."
          : "Failed to update role.",
      );
      throw error;
    }
  }

  async function deleteManagedRole(role: ManagedRole) {
    if (!isApiConfigured() || isUnsavedRole(role)) {
      setManagedRoles((current) =>
        current.filter((entry) => entry.id !== role.id),
      );
      showSuccess("Role deleted.");
      return;
    }

    const pathId = serverRoleId(role);
    if (!pathId) {
      const error = new Error("This role is not linked to a server record.");
      notifyApiError(error, "Failed to delete role.");
      throw error;
    }

    try {
      await rolesApi.remove(pathId);
      setManagedRoles((current) =>
        current.filter(
          (entry) => entry.id !== role.id && serverRoleId(entry) !== pathId,
        ),
      );
      showSuccess("Role deleted.");
      try {
        await refreshDirectory();
      } catch (error) {
        notifyApiError(error, "Deleted, but the list could not be refreshed.");
      }
    } catch (error) {
      notifyApiError(error, "Failed to delete role.");
      throw error;
    }
  }

  async function copyPassword() {
    if (!draft.password) return;
    try {
      await navigator.clipboard.writeText(draft.password);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      // ignore
    }
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-[#FAFAFA]">
      <Header
        title="Roles"
        toolbar={
          <div className="flex w-full flex-wrap items-center gap-2 md:flex-nowrap">
            <SearchField
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search"
            />

            <Select
              value={roleFilter}
              onChange={setRoleFilter}
              aria-label="All Roles"
              options={[
                { value: "", label: "All Roles" },
                ...roleOptions.map((role) => ({ value: role, label: role })),
              ]}
            />

            <div className="ml-auto flex flex-wrap items-center gap-2">
              {sessionPermissions.rolesAddUser ? (
                <Button variant="primary" onClick={openCreateModal}>
                  <Plus size={14} />
                  Add User
                </Button>
              ) : null}
              {sessionPermissions.rolesAccessManagement ? (
                <Button variant="dark" onClick={() => setRoleMgmtOpen(true)}>
                  Role Management
                </Button>
              ) : null}
            </div>
          </div>
        }
      />

      <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-[#FAFAFA] px-4 py-5 md:px-7 md:py-5">
        {loadingUsers ? (
          <AppLoader variant="table" label="Loading users" />
        ) : (
          <>
            <ScrollTable fill minWidth={1280}>
              <div>
                <div
                  className={cn(
                    PINNED_HEADER,
                    ROLE_ROW,
                    TABLE_HEADER,
                    "h-10 border-b border-[#00000014]",
                  )}
                >
                  <div />
                  <div>ID</div>
                  <div>Name</div>
                  <div>Email</div>
                  <div>Phone</div>
                  <div>Role Name</div>
                  <div className="text-right" />
                </div>

                {userWindow.visible.map((user, index) => {
                  const open = expandedId === user.id;
                  const permissions = permissionsFor(user);
                  const isLast = index === userWindow.visible.length - 1;
                  const placeholder = isUnassignedRoleRow(user);
                  const saving = pending === `apply:${user.id}`;
                  const status = isApiConfigured()
                    ? personalStatus[user.id]
                    : "ready";
                  const locked = placeholder || saving || status !== "ready";
                  const rolePermissions = findManagedRoleForUser(
                    user,
                    managedRoles,
                  )?.permissions;
                  const checkboxProps = (key: keyof RolePermissions) => {
                    const fromRole = Boolean(rolePermissions?.[key]);
                    return {
                      checked: fromRole || permissions[key],
                      disabled:
                        locked || fromRole || !sessionPermissions.rolesAddUser,
                      title: fromRole
                        ? `Granted by the ${user.type} role`
                        : undefined,
                      onChange: () =>
                        patchPermission(user, key, !permissions[key]),
                    };
                  };

                  return (
                    <div key={user.id} className="contents">
                      <div
                        className={cn(
                          ROLE_ROW,
                          "py-3.5",
                          !isLast || open ? "border-b border-[#00000014]" : "",
                        )}
                      >
                        <button
                          type="button"
                          aria-label={open ? "Collapse row" : "Expand row"}
                          onClick={() => toggleExpand(user)}
                          className="flex justify-center"
                        >
                          <ChevronRight
                            size={14}
                            className={cn(
                              "text-[#B0B0B0] transition-transform",
                              open && "rotate-90 text-[#F57850]",
                            )}
                          />
                        </button>

                        <button
                          type="button"
                          onClick={() => toggleExpand(user)}
                          className="min-w-0 justify-self-start overflow-hidden text-left"
                        >
                          <IdPill>{rolePreviewId(user, managedRoles)}</IdPill>
                        </button>

                        <div className="min-w-0 truncate text-[13px] font-semibold text-[#111118]">
                          {user.name}
                        </div>

                        <div className="min-w-0 truncate text-[13px] text-[#111118]">
                          {user.email}
                        </div>
                        <div className="min-w-0 truncate text-[13px] text-[#111118]">
                          {user.phone}
                        </div>
                        <div>
                          <span className="bg-id-pill inline-flex rounded-[6px] px-2 py-1 text-[12px] font-medium text-[#111118]">
                            {user.type}
                          </span>
                        </div>
                        <div className="text-right">
                          {sessionPermissions.rolesAddUser ? (
                            <button
                              type="button"
                              onClick={() => openEditModal(user)}
                              className="text-[13px] font-medium text-[#2165D4]"
                            >
                              {isUnassignedRoleRow(user) ? "Add User" : "Edit"}
                            </button>
                          ) : null}
                        </div>
                      </div>

                      {open ? (
                        <div
                          className={cn(
                            "col-span-full border-t border-[#00000014] bg-[#FBF9F9]",
                            SUB_ROW_PAD,
                          )}
                        >
                          <div className="overflow-x-auto">
                            <div className="grid min-w-[640px] gap-8 md:grid-cols-2 xl:grid-cols-3">
                              {ROLE_PERMISSION_GROUPS.map((group) => (
                                <div key={group.label}>
                                  <h3 className="mb-3 text-[11px] font-semibold tracking-[0.06em] text-[#2E2E2E] uppercase">
                                    {group.label}
                                  </h3>
                                  <div className="space-y-2.5">
                                    <PermissionCheckbox
                                      label={group.accessLabel}
                                      {...checkboxProps(group.accessKey)}
                                    />
                                    {group.actions.length > 0 ? (
                                      <div className="space-y-2.5 border-l border-[#00000014] pl-3">
                                        {group.actions.map((action) => (
                                          <PermissionCheckbox
                                            key={action.key}
                                            label={action.label}
                                            {...checkboxProps(action.key)}
                                          />
                                        ))}
                                      </div>
                                    ) : null}
                                  </div>
                                </div>
                              ))}
                            </div>
                          </div>
                        </div>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            </ScrollTable>
            <PaginationBar
              page={userWindow.page}
              total={userWindow.total}
              pageSize={userWindow.pageSize}
              onPageChange={userWindow.setPage}
              onPageSizeChange={userWindow.setPageSize}
            />
          </>
        )}
      </div>

      {modalOpen ? (
        <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto overscroll-none p-6 sm:items-center">
          <button
            type="button"
            aria-label="Close dialog overlay"
            className="absolute inset-0 bg-[#333333]/55"
            onClick={closeModal}
          />

          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="roles-modal-title"
            data-scroll-lock-allow
            className="relative z-10 w-full max-w-[460px] overflow-hidden overscroll-contain rounded-[14px] bg-white shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-[#00000014] px-6 pt-5 pb-3">
              <h2
                id="roles-modal-title"
                className="text-[20px] font-semibold tracking-tight text-[#111118]"
              >
                {draft.id ? "Edit User" : "Add User"}
              </h2>
              <button
                type="button"
                aria-label="Close"
                onClick={closeModal}
                className="rounded-md p-1 text-[#8A8A8A] hover:bg-[#F5F5F3]"
              >
                <X size={18} />
              </button>
            </div>

            <div className="space-y-4 px-6 pt-5 pb-5">
              <div>
                <label className="mb-1.5 block text-[11px] font-semibold text-[#2E2E2E]">
                  Name
                  <span className="text-danger"> *</span>
                </label>
                <Input
                  value={draft.name}
                  onChange={(event) =>
                    setDraft((current) => ({
                      ...current,
                      name: event.target.value,
                    }))
                  }
                  placeholder="e.g. Jane Doe"
                  className="w-full"
                />
                {formErrors.name ? (
                  <p className="mt-1 text-[12px] text-[#E25B5B]">
                    {formErrors.name}
                  </p>
                ) : null}
              </div>

              <div>
                <label className="mb-1.5 block text-[11px] font-semibold text-[#2E2E2E]">
                  Email
                  <span className="text-danger"> *</span>
                </label>
                <Input
                  type="email"
                  value={draft.email}
                  onChange={(event) =>
                    setDraft((current) => ({
                      ...current,
                      email: event.target.value,
                    }))
                  }
                  placeholder="e.g. jane@example.com"
                  className="w-full"
                />
                {formErrors.email ? (
                  <p className="mt-1 text-[12px] text-[#E25B5B]">
                    {formErrors.email}
                  </p>
                ) : null}
              </div>

              <div>
                <label className="mb-1.5 block text-[11px] font-semibold text-[#2E2E2E]">
                  {draft.id ? "Set a New Password" : "Set Password"}
                  {draft.id ? null : <span className="text-danger"> *</span>}
                </label>
                <div className="relative">
                  <Input
                    type="text"
                    value={draft.password}
                    onChange={(event) =>
                      setDraft((current) => ({
                        ...current,
                        password: event.target.value,
                      }))
                    }
                    placeholder={
                      draft.id
                        ? "Leave blank to keep current password"
                        : "Enter password"
                    }
                    className="w-full pr-10"
                  />
                  <button
                    type="button"
                    aria-label="Copy password"
                    onClick={copyPassword}
                    className="absolute top-1/2 right-2.5 -translate-y-1/2 rounded p-1 text-[#8A8A8A] hover:bg-[#F5F5F3]"
                  >
                    {copied ? (
                      <Check size={14} className="text-[#28402B]" />
                    ) : (
                      <Copy size={14} />
                    )}
                  </button>
                </div>
                {formErrors.password ? (
                  <p className="mt-1 text-[12px] text-[#E25B5B]">
                    {formErrors.password}
                  </p>
                ) : null}
              </div>

              <div>
                <label className="mb-1.5 block text-[11px] font-semibold text-[#2E2E2E]">
                  Phone
                  <span className="text-danger"> *</span>
                </label>
                <Input
                  value={draft.phone}
                  onChange={(event) =>
                    setDraft((current) => ({
                      ...current,
                      phone: event.target.value,
                    }))
                  }
                  placeholder="e.g. (555) 123-4567"
                  className="w-full"
                />
                {formErrors.phone ? (
                  <p className="mt-1 text-[12px] text-[#E25B5B]">
                    {formErrors.phone}
                  </p>
                ) : null}
              </div>

              <div>
                <label className="mb-1.5 block text-[11px] font-semibold text-[#2E2E2E]">
                  Role Name
                  <span className="text-danger"> *</span>
                </label>
                <Select
                  value={draft.type}
                  onChange={(value) =>
                    setDraft((current) => ({
                      ...current,
                      type: value as RoleUser["type"],
                    }))
                  }
                  className="w-full"
                  size="md"
                  aria-label="Role Name"
                  options={roleOptions.map((role) => ({
                    value: role,
                    label: role,
                  }))}
                />
                {formErrors.type ? (
                  <p className="mt-1 text-[12px] text-[#E25B5B]">
                    {formErrors.type}
                  </p>
                ) : null}
              </div>
            </div>

            <div className="flex items-center justify-between border-t border-[#00000014] px-6 py-4">
              {draft.id ? (
                <Button
                  variant="dangerGhost"
                  onClick={deleteUser}
                  disabled={pending !== null && pending !== "delete"}
                  loading={pending === "delete"}
                >
                  Delete User
                </Button>
              ) : (
                <span />
              )}

              <div className="flex items-center gap-3">
                <Button
                  variant="ghost"
                  onClick={closeModal}
                  disabled={pending !== null}
                >
                  Cancel
                </Button>
                <Button
                  variant="dark"
                  onClick={saveUser}
                  disabled={pending !== null && pending !== "save"}
                  loading={pending === "save"}
                >
                  Save
                </Button>
              </div>
            </div>
          </div>
        </div>
      ) : null}

      <RoleManagementModal
        open={roleMgmtOpen}
        roles={managedRoles}
        onLoadRole={loadManagedRole}
        onClose={() => setRoleMgmtOpen(false)}
        onSave={saveManagedRole}
        onDelete={deleteManagedRole}
      />
    </div>
  );
}
