import React, { useState } from 'react';
import { UtensilsCrossed } from 'lucide-react';
import { cn } from '../../utils/cn';

interface DishImageProps extends React.ImgHTMLAttributes<HTMLImageElement> {
  src?: string;
  alt: string;
  fallbackClassName?: string;
  iconClassName?: string;
}

export const DishImage: React.FC<DishImageProps> = ({
  src,
  alt,
  className,
  fallbackClassName,
  iconClassName,
  ...props
}) => {
  const [hasError, setHasError] = useState(false);

  if (!src || hasError) {
    return (
      <div
        className={cn(
          'flex items-center justify-center bg-slate-100 text-slate-400',
          className,
          fallbackClassName
        )}
        aria-label={alt}
      >
        <UtensilsCrossed className={cn('w-6 h-6 opacity-70', iconClassName)} />
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      referrerPolicy="no-referrer"
      onError={() => setHasError(true)}
      className={className}
      {...props}
    />
  );
};
