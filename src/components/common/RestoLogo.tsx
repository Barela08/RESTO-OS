import React from 'react';

export const RESTO_LOGO_PATH = '/assets/aistudio/Glossy_Neon_RESTO_OS_App_Icon_49fa850d.png';

interface RestoLogoProps {
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl';
  className?: string;
  alt?: string;
}

const SIZE_CLASSES: Record<NonNullable<RestoLogoProps['size']>, string> = {
  xs: 'w-6 h-6 rounded-md',
  sm: 'w-8 h-8 rounded-lg',
  md: 'w-9 h-9 rounded-xl',
  lg: 'w-12 h-12 rounded-2xl',
  xl: 'w-16 h-16 rounded-2xl',
};

export const RestoLogo: React.FC<RestoLogoProps> = ({
  size = 'md',
  className = '',
  alt = 'RESTO OS by HackifyPro',
}) => {
  return (
    <img
      src={RESTO_LOGO_PATH}
      alt={alt}
      referrerPolicy="no-referrer"
      className={`object-cover shrink-0 select-none ${SIZE_CLASSES[size]} ${className}`}
    />
  );
};
