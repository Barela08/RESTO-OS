import React, { useEffect, useMemo, useState } from 'react';
import { dbAdapter } from '../../services/databaseAdapter';
import {
  CustomStaffRole,
  Profile,
  SecurityAuditEvent,
  Staff,
  StaffRoleType,
} from '../../types';
import {
  STAFF_PERMISSIONS_CATALOG,
  getCanonicalDefaultPermissions,
  getPermissionLabel,
} from '../../services/permissionsCatalog';
import { AdminLayout } from '../../components/layout/AdminLayout';
import { Button } from '../../components/ui/Button';
import { Modal } from '../../components/ui/Modal';
import {
  Users,
  Shield,
  Plus,
  ShieldAlert,
  ShieldCheck,
  History,
  CheckCircle2,
  Lock,
  Pencil,
  Trash2,
  KeyRound,
} from 'lucide-react';
import { useAuthStore } from '../../store/authStore';
import { formatDateTime } from '../../utils/date';
import { auth, isFirebaseConfigured } from '../../lib/firebase';
import { sendPasswordResetEmail } from 'firebase/auth';
import { FirebaseAuthService } from '../../services/firebase/authService';
import { AuditLogRepository } from '../../services/firebase/auditLogRepository';

export const AdminStaff: React.FC = () => {
  const { role: currentRole, currentProfile } = useAuthStore();
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [, setStaffList] = useState<Staff[]>([]);
  const [customRoles, setCustomRoles] = useState<CustomStaffRole[]>([]);
  const [auditLogs, setAuditLogs] = useState<SecurityAuditEvent[]>([]);
  const [activeTab, setActiveTab] = useState<'staff' | 'roles' | 'audit'>('staff');

  // Staff Modals
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [isRoleModalOpen, setIsRoleModalOpen] = useState(false);
  const [isResetPassModalOpen, setIsResetPassModalOpen] = useState(false);
  const [selectedProfile, setSelectedProfile] = useState<Profile | null>(null);

  // Add Staff Form
  const [fullName, setFullName] = useState('');
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [selectedRole, setSelectedRole] = useState<StaffRoleType>('waiter');
  const [selectedCustomRoleId, setSelectedCustomRoleId] = useState<string>('');
  const [selectedPermissions, setSelectedPermissions] = useState<string[]>(() =>
    getCanonicalDefaultPermissions('waiter')
  );
  const [phone, setPhone] = useState('');
  const [designation, setDesignation] = useState('');

  // Edit Role & Permissions Form
  const [newRoleSelection, setNewRoleSelection] = useState<StaffRoleType>('waiter');
  const [editCustomRoleId, setEditCustomRoleId] = useState<string>('');
  const [editPermissions, setEditPermissions] = useState<string[]>([]);

  // Reset Password Form
  const [newPassword, setNewPassword] = useState('');

  // Custom Role Builder Modal
  const [isRoleBuilderOpen, setIsRoleBuilderOpen] = useState(false);
  const [editingCustomRole, setEditingCustomRole] = useState<CustomStaffRole | null>(null);
  const [roleNameInput, setRoleNameInput] = useState('');
  const [roleDescInput, setRoleDescInput] = useState('');
  const [roleBaseInput, setRoleBaseInput] = useState<CustomStaffRole['base_role']>('waiter');
  const [rolePermsInput, setRolePermsInput] = useState<string[]>(() =>
    getCanonicalDefaultPermissions('waiter')
  );
  const [deletingCustomRole, setDeletingCustomRole] = useState<CustomStaffRole | null>(null);

  const [actionMessage, setActionMessage] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const firebaseMode = isFirebaseConfigured();
  const restaurantId = currentProfile?.restaurant_id || dbAdapter.getRestaurant().id || 'rest-001-main';

  useEffect(() => {
    const update = () => {
      setProfiles([...dbAdapter.getProfiles()]);
      setStaffList([...dbAdapter.getStaff()]);
      setCustomRoles([...dbAdapter.getCustomRoles()]);
      setAuditLogs([...dbAdapter.getSecurityAuditEvents(currentRole || undefined)]);
    };
    update();
    return dbAdapter.subscribe(update);
  }, [currentRole]);

  const existingAdminProfile = useMemo(
    () => profiles.find((p) => p.role_id === 'admin') || null,
    [profiles]
  );

  const permissionGroups = useMemo(() => {
    const groups: Record<string, typeof STAFF_PERMISSIONS_CATALOG> = {};
    STAFF_PERMISSIONS_CATALOG.forEach((p) => {
      if (!groups[p.group]) groups[p.group] = [];
      groups[p.group].push(p);
    });
    return groups;
  }, []);

  const togglePermissionInList = (
    list: string[],
    setter: React.Dispatch<React.SetStateAction<string[]>>,
    key: string
  ) => {
    if (list.includes(key)) {
      setter(list.filter((k) => k !== key));
    } else {
      setter([...list, key]);
    }
  };

  const handleAddBaseRoleChange = (nextRole: StaffRoleType) => {
    setSelectedRole(nextRole);
    setSelectedCustomRoleId('');
    setSelectedPermissions(getCanonicalDefaultPermissions(nextRole));
  };

  const handleAddCustomRoleTemplateChange = (roleId: string) => {
    setSelectedCustomRoleId(roleId);
    if (!roleId) return;
    const found = customRoles.find((r) => r.id === roleId);
    if (found) {
      setSelectedRole(found.base_role);
      setSelectedPermissions([...found.permissions]);
      if (!designation.trim()) setDesignation(found.name);
    }
  };

  const handleEditBaseRoleChange = (nextRole: StaffRoleType) => {
    setNewRoleSelection(nextRole);
    setEditCustomRoleId('');
    setEditPermissions(getCanonicalDefaultPermissions(nextRole));
  };

  const handleEditCustomRoleTemplateChange = (roleId: string) => {
    setEditCustomRoleId(roleId);
    if (!roleId) return;
    const found = customRoles.find((r) => r.id === roleId);
    if (found) {
      setNewRoleSelection(found.base_role);
      setEditPermissions([...found.permissions]);
    }
  };

  const openAddStaffModal = () => {
    setActionError(null);
    setFullName('');
    setUsername('');
    setEmail('');
    setPassword('');
    setSelectedRole('waiter');
    setSelectedCustomRoleId('');
    setSelectedPermissions(getCanonicalDefaultPermissions('waiter'));
    setPhone('');
    setDesignation('');
    setIsAddModalOpen(true);
  };

  const openEditRoleModal = (prof: Profile) => {
    setActionError(null);
    setSelectedProfile(prof);
    setNewRoleSelection(prof.role_id);
    setEditCustomRoleId(prof.custom_role_id || '');
    setEditPermissions(
      prof.permissions && prof.permissions.length > 0
        ? [...prof.permissions]
        : getCanonicalDefaultPermissions(prof.role_id)
    );
    setIsRoleModalOpen(true);
  };

  const handleCreateStaff = async (e: React.FormEvent) => {
    e.preventDefault();
    setActionError(null);
    setActionMessage(null);

    if (selectedRole === 'admin' && existingAdminProfile) {
      setActionError(
        `Single Admin Policy: Only one Admin account is permitted (${existingAdminProfile.full_name} already holds Admin). Create a Custom Role or assign another role instead.`
      );
      return;
    }

    setIsSubmitting(true);
    const chosenCustom = customRoles.find((r) => r.id === selectedCustomRoleId);
    const finalPermissions =
      selectedPermissions.length > 0
        ? selectedPermissions
        : getCanonicalDefaultPermissions(selectedRole);

    try {
      if (firebaseMode) {
        await FirebaseAuthService.provisionStaffAccount({
          restaurantId,
          fullName,
          username,
          email,
          password,
          role: selectedRole,
          phone,
          designation: designation || chosenCustom?.name,
          customRoleId: chosenCustom?.id,
          customRoleName: chosenCustom?.name,
          permissions: finalPermissions,
        });
        await AuditLogRepository.recordEvent({
          restaurantId,
          eventType: 'STAFF_ACCOUNT_CREATED',
          userId: currentProfile?.id,
          username: currentProfile?.username,
          role: currentRole || 'admin',
          details: {
            createdUsername: username,
            createdRole: selectedRole,
            customRoleName: chosenCustom?.name || null,
            permissionCount: finalPermissions.length,
            email,
          },
        });
      } else {
        dbAdapter.createStaffAccount(currentRole || 'admin', {
          fullName,
          loginId: username,
          password,
          role: selectedRole,
          email,
          phone,
          designation: designation || chosenCustom?.name,
          customRoleId: chosenCustom?.id,
          customRoleName: chosenCustom?.name,
          permissions: finalPermissions,
        });
      }

      setActionMessage(
        `Staff account created for ${fullName} (${chosenCustom ? chosenCustom.name : selectedRole}) with ${finalPermissions.length} permissions.`
      );
      setIsAddModalOpen(false);
    } catch (err: unknown) {
      setActionError((err as Error).message || 'Failed to create staff account.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleUpdateRole = async () => {
    if (!selectedProfile) return;
    setActionError(null);

    if (
      newRoleSelection === 'admin' &&
      existingAdminProfile &&
      existingAdminProfile.id !== selectedProfile.id
    ) {
      setActionError(
        `Single Admin Policy: ${existingAdminProfile.full_name} is already the restaurant Admin. Only one Admin login is allowed.`
      );
      return;
    }

    setIsSubmitting(true);
    const chosenCustom = customRoles.find((r) => r.id === editCustomRoleId);
    const finalPermissions =
      editPermissions.length > 0
        ? editPermissions
        : getCanonicalDefaultPermissions(newRoleSelection);

    try {
      if (firebaseMode) {
        await FirebaseAuthService.updateStaffRoleInFirestore({
          restaurantId,
          userId: selectedProfile.id,
          newRole: newRoleSelection,
          customRoleId: chosenCustom?.id || null,
          customRoleName: chosenCustom?.name || null,
          permissions: finalPermissions,
        });
        await AuditLogRepository.recordEvent({
          restaurantId,
          eventType: 'STAFF_ROLE_UPDATED',
          userId: currentProfile?.id,
          username: currentProfile?.username,
          role: currentRole || 'admin',
          details: {
            targetUserId: selectedProfile.id,
            newRole: newRoleSelection,
            customRoleName: chosenCustom?.name || null,
            permissionsCount: finalPermissions.length,
          },
        });
      }
      dbAdapter.updateStaffRole(currentRole || 'admin', selectedProfile.id, newRoleSelection, '127.0.0.1', {
        customRoleId: chosenCustom?.id || null,
        customRoleName: chosenCustom?.name || null,
        permissions: finalPermissions,
      });

      setActionMessage(
        `Role & ${finalPermissions.length} permissions updated for ${selectedProfile.full_name}.`
      );
      setIsRoleModalOpen(false);
    } catch (err: unknown) {
      setActionError((err as Error).message || 'Failed to update role.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleResetPassword = async () => {
    if (!selectedProfile || !currentProfile) return;
    setActionError(null);
    setIsSubmitting(true);
    try {
      if (firebaseMode) {
        if (!auth || !selectedProfile.email) {
          throw new Error('Staff account must have a valid email address for Firebase password reset.');
        }
        await sendPasswordResetEmail(auth, selectedProfile.email);
        await AuditLogRepository.recordEvent({
          restaurantId,
          eventType: 'STAFF_PASSWORD_RESET_EMAIL_SENT',
          userId: currentProfile.id,
          username: currentProfile.username,
          role: currentRole || 'admin',
          details: { targetUserId: selectedProfile.id, targetEmail: selectedProfile.email },
        });
        setActionMessage(`Password reset email sent to ${selectedProfile.email}.`);
      } else {
        dbAdapter.adminResetStaffPassword(currentProfile.id, selectedProfile.id, newPassword);
        setActionMessage(`Password reset successfully for ${selectedProfile.full_name}.`);
      }
      setIsResetPassModalOpen(false);
      setNewPassword('');
    } catch (err: unknown) {
      setActionError((err as Error).message || 'Failed to reset password.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleToggleActive = async (profile: Profile) => {
    setActionError(null);
    setIsSubmitting(true);
    const nextActive = !profile.is_active;
    try {
      if (firebaseMode) {
        await FirebaseAuthService.updateStaffStatusInFirestore({
          restaurantId,
          userId: profile.id,
          isActive: nextActive,
        });
        await AuditLogRepository.recordEvent({
          restaurantId,
          eventType: nextActive ? 'STAFF_ACCOUNT_ACTIVATED' : 'STAFF_ACCOUNT_DEACTIVATED',
          userId: currentProfile?.id,
          username: currentProfile?.username,
          role: currentRole || 'admin',
          details: { targetUserId: profile.id, isActive: nextActive },
        });
        setActionMessage(`Account ${profile.full_name} is now ${nextActive ? 'ACTIVE' : 'DEACTIVATED'}.`);
      } else {
        const updated = dbAdapter.updateStaffStatus(
          currentRole || 'admin',
          profile.id,
          nextActive,
          profile.is_active ? 'Deactivated by administrator' : 'Reactivated by administrator'
        );
        setActionMessage(`Account ${profile.full_name} is now ${updated.is_active ? 'ACTIVE' : 'DEACTIVATED'}.`);
      }
    } catch (err: unknown) {
      setActionError((err as Error).message || 'Failed to toggle account status.');
    } finally {
      setIsSubmitting(false);
    }
  };

  // Custom Role Builder Handlers
  const openCreateCustomRoleModal = () => {
    setEditingCustomRole(null);
    setRoleNameInput('');
    setRoleDescInput('');
    setRoleBaseInput('waiter');
    setRolePermsInput(getCanonicalDefaultPermissions('waiter'));
    setIsRoleBuilderOpen(true);
  };

  const openEditCustomRoleModal = (roleObj: CustomStaffRole) => {
    setEditingCustomRole(roleObj);
    setRoleNameInput(roleObj.name);
    setRoleDescInput(roleObj.description || '');
    setRoleBaseInput(roleObj.base_role);
    setRolePermsInput([...roleObj.permissions]);
    setIsRoleBuilderOpen(true);
  };

  const handleSaveCustomRole = async (e: React.FormEvent) => {
    e.preventDefault();
    setActionError(null);
    setActionMessage(null);
    if (!roleNameInput.trim()) {
      setActionError('Role name is required.');
      return;
    }
    if (rolePermsInput.length === 0) {
      setActionError('Select at least one permission for this custom role.');
      return;
    }
    setIsSubmitting(true);
    try {
      const saved = await dbAdapter.saveCustomRoleAsync({
        id: editingCustomRole?.id,
        name: roleNameInput.trim(),
        description: roleDescInput.trim() || undefined,
        base_role: roleBaseInput,
        permissions: rolePermsInput,
        actorName: currentProfile?.full_name || 'Admin',
      });
      setActionMessage(`Custom role "${saved.name}" saved with ${saved.permissions.length} permissions.`);
      setIsRoleBuilderOpen(false);
    } catch (err: unknown) {
      setActionError((err as Error).message || 'Failed to save custom role.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDeleteCustomRole = async () => {
    if (!deletingCustomRole) return;
    setIsSubmitting(true);
    setActionError(null);
    try {
      const name = deletingCustomRole.name;
      await dbAdapter.deleteCustomRoleAsync(deletingCustomRole.id);
      setDeletingCustomRole(null);
      setActionMessage(`Custom role "${name}" deleted.`);
    } catch (err: unknown) {
      setActionError((err as Error).message || 'Failed to delete custom role.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const renderPermissionPicker = (
    selected: string[],
    setter: React.Dispatch<React.SetStateAction<string[]>>
  ) => (
    <div className="space-y-3 max-h-60 overflow-y-auto pr-1 border border-slate-200 rounded-xl p-3 bg-slate-50">
      {Object.entries(permissionGroups).map(([groupName, perms]) => (
        <div key={groupName} className="space-y-1.5">
          <p className="text-[10px] font-black uppercase tracking-wider text-slate-500">
            {groupName}
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
            {perms.map((perm) => {
              const checked = selected.includes(perm.key);
              return (
                <label
                  key={perm.key}
                  className={`flex items-start gap-2 p-2 rounded-lg border cursor-pointer transition-colors ${
                    checked
                      ? 'bg-orange-50/80 border-brand-orange/40 text-slate-900'
                      : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-100/60'
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => togglePermissionInList(selected, setter, perm.key)}
                    className="mt-0.5 accent-brand-orange rounded"
                  />
                  <div>
                    <span className="font-bold text-[11px] block leading-tight">{perm.label}</span>
                    <span className="text-[10px] text-slate-500 block leading-tight mt-0.5">
                      {perm.description}
                    </span>
                  </div>
                </label>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );

  return (
    <AdminLayout>
      <div className="space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-extrabold text-slate-900 tracking-tight">
              Staff, Custom Roles & Permissions
            </h1>
            <p className="text-xs text-slate-500 mt-0.5">
              Provision staff accounts (Admin & Owner), create custom roles with granular permissions, and enforce Single Admin Lock
            </p>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <Button
              variant="outline"
              leftIcon={<Shield className="w-4 h-4 text-brand-purple" />}
              onClick={openCreateCustomRoleModal}
            >
              Add Custom Role
            </Button>
            <Button
              variant="orange"
              leftIcon={<Plus className="w-4 h-4" />}
              onClick={openAddStaffModal}
            >
              Add Staff Member
            </Button>
          </div>
        </div>

        {/* Single Admin Policy Security Notice */}
        {existingAdminProfile && (
          <div className="p-3.5 bg-purple-50 border border-purple-200 text-purple-900 rounded-2xl text-xs flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Lock className="w-4 h-4 text-brand-purple shrink-0" />
              <span>
                <strong>Single Admin Account Lock Active:</strong>{' '}
                <strong>{existingAdminProfile.full_name}</strong> ({existingAdminProfile.username || existingAdminProfile.email}) is the sole Admin login. Duplicate Admin accounts are blocked automatically.
              </span>
            </div>
            <span className="px-2.5 py-0.5 rounded-full bg-purple-100 text-brand-purple font-bold text-[10px] uppercase">
              1 / 1 Admin Occupied
            </span>
          </div>
        )}

        {/* Global Feedback Banners */}
        {actionMessage && (
          <div className="p-3.5 bg-green-50 border border-green-200 text-green-800 rounded-2xl text-xs flex items-center justify-between">
            <div className="flex items-center gap-2 font-bold">
              <CheckCircle2 className="w-4 h-4 text-green-600 shrink-0" />
              <span>{actionMessage}</span>
            </div>
            <button onClick={() => setActionMessage(null)} className="text-green-600 font-bold hover:underline">
              Dismiss
            </button>
          </div>
        )}

        {actionError && (
          <div className="p-3.5 bg-red-50 border border-red-200 text-red-800 rounded-2xl text-xs flex items-center justify-between">
            <div className="flex items-center gap-2 font-bold">
              <ShieldAlert className="w-4 h-4 text-red-600 shrink-0" />
              <span>{actionError}</span>
            </div>
            <button onClick={() => setActionError(null)} className="text-red-600 font-bold hover:underline">
              Dismiss
            </button>
          </div>
        )}

        {/* Navigation Tabs */}
        <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 pb-2">
          <button
            onClick={() => setActiveTab('staff')}
            className={`px-4 py-2 rounded-xl text-xs font-bold transition-all flex items-center gap-2 ${
              activeTab === 'staff'
                ? 'bg-slate-900 text-white shadow-sm'
                : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
            }`}
          >
            <Users className="w-3.5 h-3.5" />
            <span>Staff Directory ({profiles.length})</span>
          </button>

          <button
            onClick={() => setActiveTab('roles')}
            className={`px-4 py-2 rounded-xl text-xs font-bold transition-all flex items-center gap-2 ${
              activeTab === 'roles'
                ? 'bg-slate-900 text-white shadow-sm'
                : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
            }`}
          >
            <ShieldCheck className="w-3.5 h-3.5" />
            <span>Custom Roles & Permissions ({customRoles.length})</span>
          </button>

          <button
            onClick={() => setActiveTab('audit')}
            className={`px-4 py-2 rounded-xl text-xs font-bold transition-all flex items-center gap-2 ${
              activeTab === 'audit'
                ? 'bg-slate-900 text-white shadow-sm'
                : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
            }`}
          >
            <History className="w-3.5 h-3.5" />
            <span>Security Audit Log ({auditLogs.length})</span>
          </button>
        </div>

        {/* TAB 1: STAFF DIRECTORY WITH PERMISSION VISIBILITY */}
        {activeTab === 'staff' && (
          <div className="bg-white rounded-2xl border border-slate-100 shadow-card p-6">
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead>
                  <tr className="border-b border-slate-100 text-slate-400 font-semibold">
                    <th className="py-2.5 px-3">Staff Member & Login ID</th>
                    <th className="py-2.5 px-3">Role</th>
                    <th className="py-2.5 px-3">Granted Permissions</th>
                    <th className="py-2.5 px-3">Contact</th>
                    <th className="py-2.5 px-3">Status</th>
                    <th className="py-2.5 px-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {profiles.map((prof) => {
                    const effectivePerms =
                      prof.permissions && prof.permissions.length > 0
                        ? prof.permissions
                        : getCanonicalDefaultPermissions(prof.role_id);
                    return (
                      <tr key={prof.id} className="hover:bg-slate-50/50 align-top">
                        <td className="py-3.5 px-3">
                          <p className="font-bold text-slate-900 text-sm">{prof.full_name}</p>
                          <p className="text-[11px] text-slate-500 font-mono">
                            ID: {prof.username || prof.email} • {prof.employee_id || 'Staff'}
                          </p>
                          <p className="text-[10px] text-slate-400 mt-0.5">
                            Last Login: {prof.last_login_at ? formatDateTime(prof.last_login_at) : 'Never'}
                          </p>
                        </td>

                        <td className="py-3.5 px-3 space-y-1">
                          <span
                            className={`inline-block px-2.5 py-1 rounded-full text-[10px] font-black uppercase tracking-wider border ${
                              prof.role_id === 'master_admin'
                                ? 'bg-slate-900 text-amber-300 border-slate-800'
                                : prof.role_id === 'owner'
                                ? 'bg-amber-50 text-amber-800 border-amber-300'
                                : prof.role_id === 'admin'
                                ? 'bg-purple-50 text-brand-purple border-purple-200'
                                : prof.role_id === 'counter'
                                ? 'bg-green-50 text-green-700 border-green-200'
                                : prof.role_id === 'kitchen'
                                ? 'bg-orange-50 text-brand-orange border-orange-200'
                                : 'bg-blue-50 text-blue-700 border-blue-200'
                            }`}
                          >
                            {prof.role_id.replace('_', ' ')}
                          </span>
                          {prof.custom_role_name && (
                            <span className="block text-[10px] font-bold text-indigo-700 bg-indigo-50 border border-indigo-200 px-2 py-0.5 rounded-md w-max">
                              Custom: {prof.custom_role_name}
                            </span>
                          )}
                        </td>

                        <td className="py-3.5 px-3 max-w-xs">
                          <div className="flex flex-wrap gap-1">
                            {effectivePerms.slice(0, 4).map((pKey) => (
                              <span
                                key={pKey}
                                className="px-2 py-0.5 rounded bg-slate-100 text-slate-700 text-[10px] font-semibold"
                              >
                                {getPermissionLabel(pKey)}
                              </span>
                            ))}
                            {effectivePerms.length > 4 && (
                              <button
                                type="button"
                                onClick={() => openEditRoleModal(prof)}
                                className="px-2 py-0.5 rounded bg-orange-50 text-brand-orange text-[10px] font-bold hover:underline"
                              >
                                +{effectivePerms.length - 4} more
                              </button>
                            )}
                          </div>
                          <span className="text-[10px] text-slate-400 mt-1 block">
                            {effectivePerms.length} / {STAFF_PERMISSIONS_CATALOG.length} permissions enabled
                          </span>
                        </td>

                        <td className="py-3.5 px-3 font-mono text-slate-600">
                          {prof.phone || prof.email}
                        </td>

                        <td className="py-3.5 px-3">
                          {prof.is_active ? (
                            <span className="inline-flex items-center gap-1.5 text-green-700 font-bold bg-green-50 px-2 py-0.5 rounded-full border border-green-200">
                              <span className="w-1.5 h-1.5 rounded-full bg-green-500" />
                              Active
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1.5 text-red-700 font-bold bg-red-50 px-2 py-0.5 rounded-full border border-red-200">
                              <span className="w-1.5 h-1.5 rounded-full bg-red-500" />
                              Deactivated
                            </span>
                          )}
                        </td>

                        <td className="py-3.5 px-3 text-right">
                          <div className="flex items-center justify-end gap-1.5 flex-wrap">
                            <button
                              type="button"
                              onClick={() => openEditRoleModal(prof)}
                              className="px-2.5 py-1 bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-lg text-[11px] font-bold transition-colors"
                            >
                              Role & Perms
                            </button>

                            <button
                              type="button"
                              onClick={() => {
                                setSelectedProfile(prof);
                                setIsResetPassModalOpen(true);
                              }}
                              className="px-2.5 py-1 bg-amber-50 hover:bg-amber-100 text-amber-800 rounded-lg text-[11px] font-bold transition-colors"
                            >
                              Reset Password
                            </button>

                            {prof.role_id !== 'owner' &&
                              prof.role_id !== 'master_admin' &&
                              prof.id !== currentProfile?.id && (
                                <button
                                  type="button"
                                  onClick={() => handleToggleActive(prof)}
                                  className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition-colors ${
                                    prof.is_active
                                      ? 'bg-red-50 hover:bg-red-100 text-red-700'
                                      : 'bg-green-50 hover:bg-green-100 text-green-700'
                                  }`}
                                >
                                  {prof.is_active ? 'Deactivate' : 'Activate'}
                                </button>
                              )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* TAB 2: CUSTOM ROLES & PERMISSION MATRIX */}
        {activeTab === 'roles' && (
          <div className="space-y-4">
            <div className="bg-white rounded-2xl border border-slate-100 shadow-card p-6 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-100">
                <div>
                  <h3 className="text-sm font-extrabold text-slate-900">
                    Custom Staff Roles & Permission Templates ({customRoles.length})
                  </h3>
                  <p className="text-xs text-slate-500">
                    Create roles like Floor Captain, Shift Manager, or Delivery Coordinator and choose exact permissions for each.
                  </p>
                </div>
                <Button
                  size="sm"
                  variant="orange"
                  leftIcon={<Plus className="w-3.5 h-3.5" />}
                  onClick={openCreateCustomRoleModal}
                >
                  Create Custom Role
                </Button>
              </div>

              {customRoles.length === 0 ? (
                <div className="py-12 text-center text-slate-400 text-xs">
                  <Shield className="w-10 h-10 mx-auto mb-2 opacity-40" />
                  <p className="font-bold text-slate-700 text-sm">No Custom Roles Created Yet</p>
                  <p className="mt-1">
                    Click "Create Custom Role" to define custom permission sets for your restaurant team.
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {customRoles.map((roleObj) => {
                    const assignedCount = profiles.filter((p) => p.custom_role_id === roleObj.id).length;
                    return (
                      <div
                        key={roleObj.id}
                        className="p-4 rounded-2xl border border-slate-200 bg-slate-50/60 space-y-3 flex flex-col justify-between"
                      >
                        <div className="space-y-2">
                          <div className="flex items-start justify-between gap-2">
                            <div>
                              <h4 className="font-extrabold text-sm text-slate-900">{roleObj.name}</h4>
                              <p className="text-[11px] text-slate-500">
                                {roleObj.description || 'Custom operational role template'}
                              </p>
                            </div>
                            <span className="px-2 py-0.5 rounded-full bg-indigo-100 text-indigo-800 text-[10px] font-bold uppercase shrink-0">
                              Base: {roleObj.base_role}
                            </span>
                          </div>

                          <div className="flex flex-wrap gap-1.5 pt-1">
                            {roleObj.permissions.map((permKey) => (
                              <span
                                key={permKey}
                                className="px-2 py-0.5 rounded-md bg-white border border-slate-200 text-slate-700 text-[10px] font-semibold"
                              >
                                {getPermissionLabel(permKey)}
                              </span>
                            ))}
                          </div>
                        </div>

                        <div className="flex items-center justify-between pt-2.5 border-t border-slate-200 text-[11px]">
                          <span className="text-slate-500 font-medium">
                            {assignedCount} staff {assignedCount === 1 ? 'member' : 'members'} assigned
                          </span>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => openEditCustomRoleModal(roleObj)}
                              className="px-2.5 py-1 rounded-lg bg-white border border-slate-200 hover:bg-slate-100 text-slate-700 font-bold inline-flex items-center gap-1"
                            >
                              <Pencil className="w-3 h-3" /> Edit
                            </button>
                            <button
                              type="button"
                              onClick={() => setDeletingCustomRole(roleObj)}
                              className="px-2.5 py-1 rounded-lg bg-red-50 hover:bg-red-100 text-red-700 font-bold inline-flex items-center gap-1"
                            >
                              <Trash2 className="w-3 h-3" /> Delete
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )}

        {/* TAB 3: SECURITY AUDIT & ACTIVITY LOGS */}
        {activeTab === 'audit' && (
          <div className="bg-white rounded-2xl border border-slate-100 shadow-card p-6">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100 mb-4">
              <div>
                <h3 className="font-extrabold text-sm text-slate-900">Security Audit Trail</h3>
                <p className="text-xs text-slate-500">
                  Live immutable log of authentication events, custom roles & role changes
                </p>
              </div>
              <span className="text-xs font-mono text-slate-400">Total: {auditLogs.length} Events</span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead>
                  <tr className="border-b border-slate-100 text-slate-400 font-semibold">
                    <th className="py-2.5 px-3">Timestamp</th>
                    <th className="py-2.5 px-3">Event Type</th>
                    <th className="py-2.5 px-3">User / Identity</th>
                    <th className="py-2.5 px-3">Assigned Role</th>
                    <th className="py-2.5 px-3">IP Address</th>
                    <th className="py-2.5 px-3">Result</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 font-mono">
                  {auditLogs.slice(0, 50).map((log) => (
                    <tr key={log.id} className="hover:bg-slate-50/50">
                      <td className="py-2.5 px-3 text-slate-500 text-[11px]">
                        {formatDateTime(log.timestamp)}
                      </td>
                      <td className="py-2.5 px-3 font-bold text-slate-800">{log.event_type}</td>
                      <td className="py-2.5 px-3 text-slate-700 font-semibold">
                        {log.username || 'System / Anonymous'}
                      </td>
                      <td className="py-2.5 px-3 text-slate-500 uppercase text-[10px] font-bold">
                        {log.role || '—'}
                      </td>
                      <td className="py-2.5 px-3 text-slate-400 text-[11px]">
                        {log.ip_address || '127.0.0.1'}
                      </td>
                      <td className="py-2.5 px-3">
                        <span
                          className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                            log.result === 'SUCCESS'
                              ? 'bg-green-100 text-green-700'
                              : log.result === 'BLOCKED'
                              ? 'bg-amber-100 text-amber-800'
                              : 'bg-red-100 text-red-700'
                          }`}
                        >
                          {log.result}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* MODAL 1: ADD STAFF ACCOUNT */}
        <Modal
          isOpen={isAddModalOpen}
          onClose={() => setIsAddModalOpen(false)}
          title="Create New Staff Account"
          description="Provision credentials with a base or custom role and granular permissions"
        >
          <form onSubmit={handleCreateStaff} className="space-y-3.5 text-xs text-left">
            <div>
              <label className="font-bold text-slate-700 block mb-1">Full Name *</label>
              <input
                type="text"
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder="e.g. Ramesh Patel"
                className="w-full px-3 py-2 border border-slate-200 rounded-xl focus:outline-none focus:border-brand-orange"
                required
              />
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="font-bold text-slate-700 block mb-1">Login Username *</label>
                <input
                  type="text"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="e.g. waiter2"
                  className="w-full px-3 py-2 border border-slate-200 rounded-xl focus:outline-none focus:border-brand-orange"
                  required
                />
              </div>

              <div>
                <label className="font-bold text-slate-700 block mb-1">Base Terminal Role *</label>
                <select
                  value={selectedRole}
                  onChange={(e) => handleAddBaseRoleChange(e.target.value as StaffRoleType)}
                  className="w-full px-3 py-2 border border-slate-200 rounded-xl focus:outline-none focus:border-brand-orange font-bold text-slate-800 bg-white"
                >
                  <option value="waiter">Waiter (Floor Terminal)</option>
                  <option value="kitchen">Kitchen Staff (KDS)</option>
                  <option value="counter">Cash Counter (POS)</option>
                  {!existingAdminProfile ? (
                    <option value="admin">Administrator (Operations)</option>
                  ) : (
                    <option value="admin" disabled>
                      Administrator (Locked — 1 Admin Exists)
                    </option>
                  )}
                  {(currentRole === 'owner' || currentRole === 'master_admin') && (
                    <option value="owner">Owner (Executive)</option>
                  )}
                  {currentRole === 'master_admin' && (
                    <option value="master_admin">Master Admin (Platform)</option>
                  )}
                </select>
              </div>
            </div>

            {customRoles.length > 0 && (
              <div>
                <label className="font-bold text-slate-700 block mb-1">
                  Apply Custom Role Template (Optional):
                </label>
                <select
                  value={selectedCustomRoleId}
                  onChange={(e) => handleAddCustomRoleTemplateChange(e.target.value)}
                  className="w-full px-3 py-2 border border-indigo-200 rounded-xl bg-indigo-50/40 font-semibold text-slate-800"
                >
                  <option value="">None — use base role permissions</option>
                  {customRoles.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name} ({r.permissions.length} permissions • Base: {r.base_role})
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="font-bold text-slate-700 block mb-1">Email Address *</label>
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="ramesh@resto.os"
                  className="w-full px-3 py-2 border border-slate-200 rounded-xl focus:outline-none focus:border-brand-orange"
                  required
                />
              </div>

              <div>
                <label className="font-bold text-slate-700 block mb-1">Password *</label>
                <input
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Minimum 6 characters"
                  className="w-full px-3 py-2 border border-slate-200 rounded-xl focus:outline-none focus:border-brand-orange font-mono"
                  required
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="font-bold text-slate-700 block mb-1">Mobile Phone</label>
                <input
                  type="tel"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="+91 98888 12345"
                  className="w-full px-3 py-2 border border-slate-200 rounded-xl focus:outline-none focus:border-brand-orange"
                />
              </div>

              <div>
                <label className="font-bold text-slate-700 block mb-1">Designation Title</label>
                <input
                  type="text"
                  value={designation}
                  onChange={(e) => setDesignation(e.target.value)}
                  placeholder="e.g. Floor Captain"
                  className="w-full px-3 py-2 border border-slate-200 rounded-xl focus:outline-none focus:border-brand-orange"
                />
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="font-bold text-slate-700">
                  Permissions Granted ({selectedPermissions.length} selected)
                </label>
              </div>
              {renderPermissionPicker(selectedPermissions, setSelectedPermissions)}
            </div>

            <Button type="submit" variant="orange" className="w-full mt-2 font-bold" isLoading={isSubmitting}>
              Create Staff Account
            </Button>
          </form>
        </Modal>

        {/* MODAL 2: EDIT STAFF ROLE & PERMISSIONS */}
        <Modal
          isOpen={isRoleModalOpen}
          onClose={() => setIsRoleModalOpen(false)}
          title="Edit Staff Role & Permissions"
          description={`Control exact terminal access and permissions for ${selectedProfile?.full_name}`}
        >
          <div className="space-y-4 text-xs text-left">
            <div>
              <label className="font-bold text-slate-700 block mb-1">Base Terminal Role:</label>
              <select
                value={newRoleSelection}
                onChange={(e) => handleEditBaseRoleChange(e.target.value as StaffRoleType)}
                className="w-full px-3.5 py-2.5 border border-slate-200 rounded-xl focus:outline-none focus:border-brand-orange font-bold text-slate-800 text-sm bg-white"
              >
                <option value="waiter">Waiter (Floor Terminal)</option>
                <option value="kitchen">Kitchen Staff (KDS)</option>
                <option value="counter">Cash Counter (POS)</option>
                {!existingAdminProfile || existingAdminProfile.id === selectedProfile?.id ? (
                  <option value="admin">Administrator (Operations)</option>
                ) : (
                  <option value="admin" disabled>
                    Administrator (Locked — 1 Admin Exists)
                  </option>
                )}
                {(currentRole === 'owner' || currentRole === 'master_admin') && (
                  <option value="owner">Owner (Executive)</option>
                )}
                {currentRole === 'master_admin' && (
                  <option value="master_admin">Master Admin (Platform)</option>
                )}
              </select>
            </div>

            {customRoles.length > 0 && (
              <div>
                <label className="font-bold text-slate-700 block mb-1">Custom Role Template:</label>
                <select
                  value={editCustomRoleId}
                  onChange={(e) => handleEditCustomRoleTemplateChange(e.target.value)}
                  className="w-full px-3 py-2 border border-indigo-200 rounded-xl bg-indigo-50/40 font-semibold text-slate-800"
                >
                  <option value="">Custom / Base Role Selection</option>
                  {customRoles.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name} ({r.permissions.length} permissions)
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div>
              <label className="font-bold text-slate-700 block mb-1">
                Individual Permissions ({editPermissions.length} enabled):
              </label>
              {renderPermissionPicker(editPermissions, setEditPermissions)}
            </div>

            <Button variant="orange" className="w-full font-bold" isLoading={isSubmitting} onClick={handleUpdateRole}>
              Save Role & Permissions
            </Button>
          </div>
        </Modal>

        {/* MODAL 3: RESET PASSWORD */}
        <Modal
          isOpen={isResetPassModalOpen}
          onClose={() => setIsResetPassModalOpen(false)}
          title="Reset Staff Password"
          description={
            firebaseMode
              ? `Send a Firebase Auth password reset link to ${selectedProfile?.email || selectedProfile?.full_name}`
              : `Set a new secure password for ${selectedProfile?.full_name}`
          }
        >
          <div className="space-y-4 text-xs text-left">
            {firebaseMode ? (
              <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs flex items-start gap-2">
                <KeyRound className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                <span>
                  Firebase Authentication will send a secure password reset link directly to{' '}
                  <strong className="font-mono">{selectedProfile?.email || 'the staff email'}</strong>.
                </span>
              </div>
            ) : (
              <div>
                <label className="font-bold text-slate-700 block mb-1">New Password (min 6 chars):</label>
                <input
                  type="password"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="Enter new password"
                  className="w-full px-3.5 py-2.5 border border-slate-200 rounded-xl focus:outline-none focus:border-brand-orange font-mono"
                />
              </div>
            )}

            <Button variant="orange" className="w-full font-bold" isLoading={isSubmitting} onClick={handleResetPassword}>
              {firebaseMode ? 'Send Password Reset Email' : 'Apply New Password'}
            </Button>
          </div>
        </Modal>

        {/* MODAL 4: CREATE / EDIT CUSTOM ROLE */}
        <Modal
          isOpen={isRoleBuilderOpen}
          onClose={() => setIsRoleBuilderOpen(false)}
          title={editingCustomRole ? `Edit Custom Role: ${editingCustomRole.name}` : 'Create Custom Staff Role'}
          description="Define a reusable role name and toggle exact permissions for staff assigned to it"
        >
          <form onSubmit={handleSaveCustomRole} className="space-y-3.5 text-xs text-left">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="font-bold text-slate-700 block mb-1">Custom Role Name *</label>
                <input
                  type="text"
                  value={roleNameInput}
                  onChange={(e) => setRoleNameInput(e.target.value)}
                  placeholder="e.g. Floor Captain, Shift Supervisor"
                  className="w-full px-3 py-2 border border-slate-200 rounded-xl focus:outline-none focus:border-brand-orange"
                  required
                />
              </div>

              <div>
                <label className="font-bold text-slate-700 block mb-1">Base Terminal *</label>
                <select
                  value={roleBaseInput}
                  onChange={(e) => {
                    const next = e.target.value as CustomStaffRole['base_role'];
                    setRoleBaseInput(next);
                    if (!editingCustomRole) {
                      setRolePermsInput(getCanonicalDefaultPermissions(next));
                    }
                  }}
                  className="w-full px-3 py-2 border border-slate-200 rounded-xl bg-white font-bold text-slate-800"
                >
                  <option value="waiter">Waiter Terminal</option>
                  <option value="kitchen">Kitchen Terminal (KDS)</option>
                  <option value="counter">Cash Counter Terminal (POS)</option>
                </select>
              </div>
            </div>

            <div>
              <label className="font-bold text-slate-700 block mb-1">Description</label>
              <input
                type="text"
                value={roleDescInput}
                onChange={(e) => setRoleDescInput(e.target.value)}
                placeholder="e.g. Can confirm orders, manage menu out-of-stock, and verify vouchers"
                className="w-full px-3 py-2 border border-slate-200 rounded-xl focus:outline-none focus:border-brand-orange"
              />
            </div>

            <div>
              <label className="font-bold text-slate-700 block mb-1">
                Role Permissions ({rolePermsInput.length} selected) *
              </label>
              {renderPermissionPicker(rolePermsInput, setRolePermsInput)}
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" size="sm" variant="outline" onClick={() => setIsRoleBuilderOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" size="sm" variant="orange" isLoading={isSubmitting}>
                {editingCustomRole ? 'Save Role Changes' : 'Create Custom Role'}
              </Button>
            </div>
          </form>
        </Modal>

        {/* MODAL 5: DELETE CUSTOM ROLE CONFIRMATION */}
        <Modal
          isOpen={Boolean(deletingCustomRole)}
          onClose={() => setDeletingCustomRole(null)}
          title="Delete Custom Role"
          description="Existing staff members keep their base terminal login."
        >
          <div className="space-y-4 text-xs text-left">
            <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-red-900">
              Delete custom role <strong>{deletingCustomRole?.name}</strong>?
            </div>
            <div className="flex justify-end gap-2">
              <Button size="sm" variant="outline" onClick={() => setDeletingCustomRole(null)}>
                Cancel
              </Button>
              <Button size="sm" variant="danger" isLoading={isSubmitting} onClick={handleDeleteCustomRole}>
                Delete Role
              </Button>
            </div>
          </div>
        </Modal>
      </div>
    </AdminLayout>
  );
};
