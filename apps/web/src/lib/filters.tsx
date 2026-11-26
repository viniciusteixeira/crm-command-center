import { createContext, useContext, useState, type ReactNode } from 'react';
import { VISIBLE_BRANDS, PERIODS, type Period } from '@crm/shared';

export type { Period };

function initialBrand(): string {
  const stored = localStorage.getItem('crm_brand');
  const ok = VISIBLE_BRANDS.some((b) => b.key === stored);
  return ok ? (stored as string) : VISIBLE_BRANDS[0]!.key;
}

function initialPeriod(): Period {
  const stored = localStorage.getItem('crm_period');
  return PERIODS.includes(stored as Period) ? (stored as Period) : 'today';
}

interface FiltersCtx {
  brand: string;
  setBrand: (b: string) => void;
  period: Period;
  setPeriod: (p: Period) => void;
}

const Ctx = createContext<FiltersCtx>(null as unknown as FiltersCtx);

export function FiltersProvider({ children }: { children: ReactNode }) {
  const [brand, setBrand] = useState<string>(initialBrand());
  const [period, setPeriod] = useState<Period>(initialPeriod());

  const set = (b: string) => {
    localStorage.setItem('crm_brand', b);
    setBrand(b);
  };
  const setP = (p: Period) => {
    localStorage.setItem('crm_period', p);
    setPeriod(p);
  };

  return <Ctx.Provider value={{ brand, setBrand: set, period, setPeriod: setP }}>{children}</Ctx.Provider>;
}

export const useFilters = () => useContext(Ctx);
