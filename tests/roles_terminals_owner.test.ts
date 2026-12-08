import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { resolve } from 'path';
import { dbAdapter } from '../src/services/databaseAdapter';
import { getDashboardForRole } from '../src/app/guards/RoleBasedGuard';

describe('Custom Roles, Operational Terminals & Admin-Created Owner Flows', () => {
  it('allows an Admin to create an Owner account and assign/promote Owner role while keeping Master Admin and Owner deactivation locked', () => {
    const suffix = Date.now();
    const createdOwner = dbAdapter.createStaffAccount('admin', {
      fullName: 'Co-Owner Neha Kapoor',
      loginId: `coowner_${suffix}`,
      email: `coowner_${suffix}@resto.os`,
      password: 'OwnerPass@2026',
      role: 'owner',
      designation: 'Co-Owner',
      assignedTerminalId: 'term-own-1',
      assignedTerminalName: 'Owner Executive Terminal',
    });

    expect(createdOwner.success).toBe(true);
    expect(createdOwner.profile.role_id).toBe('owner');
    expect(createdOwner.profile.assigned_terminal_id).toBe('term-own-1');
    expect(getDashboardForRole('owner', createdOwner.profile)).toBe('/owner?terminal=term-own-1');

    // Admin can also promote a staff member to Owner
    const staffAcc = dbAdapter.createStaffAccount('admin', {
      fullName: 'Promotable Manager',
      loginId: `mgr_${suffix}`,
      email: `mgr_${suffix}@resto.os`,
      password: 'MgrPass@2026',
      role: 'counter',
    });
    const promoted = dbAdapter.updateStaffRole('admin', staffAcc.profile.id, 'owner');
    expect(promoted.role_id).toBe('owner');

    // Admin CANNOT create or promote Master Admin
    expect(() =>
      dbAdapter.createStaffAccount('admin', {
        fullName: 'Blocked Master',
        loginId: `madmin_${suffix}`,
        email: `madmin_${suffix}@resto.os`,
        password: 'Password@123',
        role: 'master_admin',
      })
    ).toThrow(/Forbidden/i);

    // Admin CANNOT deactivate an Owner account
    expect(() => dbAdapter.updateStaffStatus('admin', createdOwner.profile.id, false)).toThrow(
      /Forbidden/i
    );
  });

  it('supports Custom Role creation with owner/admin base roles and default terminal binding', async () => {
    const ownerRole = await dbAdapter.saveCustomRoleAsync({
      name: 'Managing Partner',
      description: 'Executive partner with full POS and CMS access',
      base_role: 'owner',
      terminal_id: 'term-own-1',
      permissions: ['confirm_orders', 'settle_bills', 'view_analytics', 'manage_website_cms'],
      actorName: 'Admin',
    });

    expect(ownerRole.base_role).toBe('owner');
    expect(ownerRole.terminal_id).toBe('term-own-1');
    expect(ownerRole.terminal_name).toBe('Owner Executive Terminal');
    expect(dbAdapter.getCustomRoles().some((r) => r.id === ownerRole.id)).toBe(true);

    const adminRole = await dbAdapter.saveCustomRoleAsync({
      name: 'Operations Lead',
      description: 'Back-office manager template',
      base_role: 'admin',
      terminal_id: 'term-adm-1',
      permissions: ['manage_staff_roles', 'manage_menu', 'manage_tables_qr'],
      actorName: 'Owner',
    });

    expect(adminRole.base_role).toBe('admin');
    expect(adminRole.terminal_id).toBe('term-adm-1');

    await dbAdapter.deleteCustomRoleAsync(ownerRole.id);
    await dbAdapter.deleteCustomRoleAsync(adminRole.id);
  });

  it('supports Terminal CRUD, Kitchen Station synchronization, and terminal-aware routing', async () => {
    const kdsTerm = await dbAdapter.saveTerminalAsync({
      name: 'Tandoor Grill Line KDS',
      code: 'KDS-TND',
      terminal_type: 'KITCHEN_STATION',
      floor_area: 'Open Kitchen',
      description: 'Dedicated tandoor and kebab screen',
      is_active: true,
      actorName: 'Admin',
    });

    expect(kdsTerm.station_id).toBeTruthy();
    expect(kdsTerm.route_path).toContain(`/kitchen?station=${kdsTerm.station_id}`);
    expect(dbAdapter.getKitchenStations().some((s) => s.id === kdsTerm.station_id && s.name === 'Tandoor Grill Line KDS')).toBe(true);

    const posTerm = await dbAdapter.saveTerminalAsync({
      name: 'Patio Express Counter POS',
      code: 'POS-PAT',
      terminal_type: 'COUNTER_POS',
      floor_area: 'Garden Patio',
      is_active: true,
      actorName: 'Admin',
    });

    const suffix = Date.now();
    const chef = dbAdapter.createStaffAccount('admin', {
      fullName: 'Chef Tandoor',
      loginId: `chef_tnd_${suffix}`,
      email: `chef_tnd_${suffix}@resto.os`,
      password: 'ChefPass@2026',
      role: 'kitchen',
      assignedTerminalId: kdsTerm.id,
    });

    expect(getDashboardForRole('kitchen', chef.profile)).toBe(kdsTerm.route_path);
    expect(getDashboardForRole('kitchen')).toBe('/kitchen');

    // Pausing terminal falls back to base role route
    await dbAdapter.saveTerminalAsync({
      id: kdsTerm.id,
      name: kdsTerm.name,
      code: kdsTerm.code,
      terminal_type: 'KITCHEN_STATION',
      is_active: false,
    });
    expect(getDashboardForRole('kitchen', chef.profile)).toBe('/kitchen');

    // Deleting terminal removes linked kitchen station and clears profile assignment
    await dbAdapter.deleteTerminalAsync(kdsTerm.id);
    await dbAdapter.deleteTerminalAsync(posTerm.id);

    expect(dbAdapter.getKitchenStations().some((s) => s.id === kdsTerm.station_id)).toBe(false);
    const refreshedChef = dbAdapter.getProfiles().find((p) => p.id === chef.profile.id);
    expect(refreshedChef?.assigned_terminal_id).toBeNull();
  });

  it('enforces terminals and owner custom role schemas in firestore.rules', () => {
    const rulesContent = readFileSync(resolve(process.cwd(), 'firestore.rules'), 'utf8');
    expect(rulesContent).toContain('function isValidTerminal(data)');
    expect(rulesContent).toContain('match /terminals/{terminalId}');
    expect(rulesContent).toContain("'owner'");
    expect(rulesContent).toContain("data.baseRole in ['waiter', 'kitchen', 'counter', 'admin', 'owner']");
  });
});
