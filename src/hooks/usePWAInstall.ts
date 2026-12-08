import { useCallback, useEffect, useState } from 'react';
import {
  InstallableAppRole,
  pwaInstallService,
  ROLE_PWA_APPS,
  RolePWAAppMetadata,
} from '../services/pwaInstallService';

export function usePWAInstall(role?: InstallableAppRole | null) {
  const [canNativeInstall, setCanNativeInstall] = useState(() =>
    pwaInstallService.hasNativePrompt()
  );
  const [isInstalled, setIsInstalled] = useState(() => pwaInstallService.getIsInstalled());
  const isIOS = pwaInstallService.isIOS();

  useEffect(() => {
    const sync = () => {
      setCanNativeInstall(pwaInstallService.hasNativePrompt());
      setIsInstalled(pwaInstallService.getIsInstalled());
    };
    sync();
    return pwaInstallService.subscribe(sync);
  }, []);

  useEffect(() => {
    if (role) {
      pwaInstallService.applyRoleManifest(role);
    }
  }, [role]);

  const roleMetadata: RolePWAAppMetadata | null = role ? ROLE_PWA_APPS[role] : null;

  const triggerInstall = useCallback(
    async (targetRole?: InstallableAppRole) => {
      const effectiveRole = targetRole || role || undefined;
      return pwaInstallService.promptInstall(effectiveRole);
    },
    [role]
  );

  return {
    roleMetadata,
    canNativeInstall,
    isInstalled,
    isIOS,
    triggerInstall,
    applyRoleManifest: (r: InstallableAppRole) => pwaInstallService.applyRoleManifest(r),
  };
}
