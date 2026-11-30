import type { Metadata } from 'next';
import ValidationWorkbench from '@/app/components/ValidationWorkbench';

export const metadata: Metadata = {
  title: 'Strategy Validation Workbench | MacroLync',
  description: 'Local-only diagnostics for actual closed-trade outcomes using confidence intervals, moving-block bootstrap and chronological walk-forward validation.',
};

export default function StrategyValidationPage() {
  return <ValidationWorkbench />;
}
