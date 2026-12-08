import React, { useEffect, useState } from 'react';
import { ArrowUp } from 'lucide-react';
import { cn } from '../../utils/cn';

interface BackToTopButtonProps {
  threshold?: number;
  className?: string;
  accentColor?: string;
}

export const BackToTopButton: React.FC<BackToTopButtonProps> = ({
  threshold = 300,
  className,
  accentColor,
}) => {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const checkScroll = () => {
      setVisible(window.scrollY > threshold);
    };
    checkScroll();
    window.addEventListener('scroll', checkScroll, { passive: true });
    return () => window.removeEventListener('scroll', checkScroll);
  }, [threshold]);

  const handleScrollToTop = () => {
    const prefersReduced =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    window.scrollTo({
      top: 0,
      behavior: prefersReduced ? 'auto' : 'smooth',
    });
  };

  return (
    <button
      type="button"
      onClick={handleScrollToTop}
      aria-label="Back to top"
      title="Back to top"
      className={cn(
        'fixed right-4 sm:right-6 bottom-6 z-40 w-11 h-11 rounded-full shadow-lg border border-white/20 text-white flex items-center justify-center transition-all duration-300 no-print focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 active:scale-95',
        !accentColor && 'bg-slate-900 hover:bg-slate-800',
        visible
          ? 'opacity-100 translate-y-0 pointer-events-auto'
          : 'opacity-0 translate-y-4 pointer-events-none',
        className
      )}
      style={accentColor ? { backgroundColor: accentColor } : undefined}
    >
      <ArrowUp className="w-5 h-5" />
    </button>
  );
};
