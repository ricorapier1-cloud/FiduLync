import type { Metadata } from 'next';
import ValidationWorkbench from '@/app/components/ValidationWorkbench';

export const metadata: Metadata = {
  title: 'Strategy Validation Workbench',
  description: 'Local-only validation of actual closed-trade outcomes using confidence intervals, block bootstrap and walk-forward analysis.',
};

export default function StrategyValidationPage() {
  return <ValidationWorkbench />;
}
