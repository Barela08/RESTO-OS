import React, { useEffect, useRef, useState } from 'react';
import { formatCurrency } from '../../utils/currency';

interface AnimatedPriceProps {
  amount: number;
  className?: string;
  durationMs?: number;
}

export const AnimatedPrice: React.FC<AnimatedPriceProps> = ({
  amount,
  className = '',
  durationMs = 220,
}) => {
  const safeTarget = Number.isFinite(amount) ? amount : 0;
  const [displayAmount, setDisplayAmount] = useState<number>(safeTarget);
  const [pulseKey, setPulseKey] = useState<number>(0);
  const prevTargetRef = useRef<number>(safeTarget);
  const rafRef = useRef<number | null>(null);

  useEffect(() => {
    const startVal = prevTargetRef.current;
    if (Math.abs(startVal - safeTarget) < 0.01) {
      setDisplayAmount(safeTarget);
      return;
    }

    prevTargetRef.current = safeTarget;

    if (
      typeof window === 'undefined' ||
      window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches
    ) {
      setDisplayAmount(safeTarget);
      return;
    }

    setPulseKey((k) => k + 1);
    const startTime = performance.now();

    const step = (now: number) => {
      const elapsed = now - startTime;
      const progress = Math.min(1, elapsed / durationMs);
      const eased = 1 - Math.pow(1 - progress, 3);
      const nextVal = startVal + (safeTarget - startVal) * eased;
      setDisplayAmount(progress >= 1 ? safeTarget : nextVal);
      if (progress < 1) {
        rafRef.current = window.requestAnimationFrame(step);
      }
    };

    rafRef.current = window.requestAnimationFrame(step);
    return () => {
      if (rafRef.current !== null && typeof window !== 'undefined') {
        window.cancelAnimationFrame(rafRef.current);
      }
    };
  }, [safeTarget, durationMs]);

  return (
    <span
      key={pulseKey}
      className={`tabular-nums ${pulseKey > 0 ? 'price-tick-bump' : ''} ${className}`}
    >
      {formatCurrency(displayAmount)}
    </span>
  );
};
